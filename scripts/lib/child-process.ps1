#Requires -Version 5.1
<#
 子进程调用与日志读取辅助（scripts/test-api.ps1 用点号引入）。

 三个必须一起处理的坑（移动时请保持完整，它们互相依赖）：
   1. 输出不能用管道捕获 —— 被调用的 start-dev.ps1 会再拉起长期运行的 dev server，孙进程
      继承管道写端后父进程读不到 EOF，会一直挂住；
   2. 输出也不能直接用 .NET 读文件 —— 孙进程继承了日志文件句柄，普通 ReadAllLines 会撞上共享
      冲突，所以这里交给 cmd.exe 重定向，再用共享读读回；
   3. Windows PowerShell 5.1 下 Start-Process -PassThru + WaitForExit(ms) 取不到 ExitCode，
      而 -Wait 在 PowerShell 7 会等整棵进程树，所以改用 [System.Diagnostics.Process] + cmd.exe
      包装，只等 cmd 本身。

 另外落地"一次性口令不留在磁盘上"的要求：子脚本打印的 ADMIN_PASSWORD 在写回日志前遮盖，
 控制台回显保持原样（口令只该在控制台出现一次）。
#>
function Quote-Argument {
    <#
    .SYNOPSIS
        为 Start-Process 的 -ArgumentList 加引号（路径可能含空格）。
    #>
    param([string]$Value)
    if ($null -eq $Value) { return '""' }
    if ($Value -match '[\s"]') { return '"' + $Value.Replace('"', '\"') + '"' }
    return $Value
}

function Hide-GeneratedPassword {
    <#
    .SYNOPSIS
        把子脚本输出里的管理口令明文替换成占位串，用于写回日志文件。
    .DESCRIPTION
        start-dev.ps1 首次运行（或修补 .env.local）时会把新生成的 ADMIN_PASSWORD 打印一次。
        本脚本把它的 stdout 重定向到 .dev-logs\child-start-dev.out.log，那一行会原样落到磁盘上，
        等于给这份一次性口令又存了一份明文副本（.dev-logs 虽被 gitignore，仍是本机可读文件）。
        这里只遮住口令值，保留“已重新生成”等诊断尾巴，排查信息不丢；控制台回显仍然完整，因为
        “口令只打印一次”正是 start-dev.ps1 的约定。
    #>
    param([string]$Text)

    if ([string]::IsNullOrEmpty($Text)) { return $Text }
    $result = New-Object System.Collections.Generic.List[string]
    foreach ($line in ($Text -split "`r?`n")) {
        if ($line -notmatch '管理口令 ADMIN_PASSWORD') { $result.Add($line); continue }
        $labelIndex = $line.IndexOf('ADMIN_PASSWORD', [System.StringComparison]::Ordinal)
        if ($labelIndex -lt 0) { $result.Add($line); continue }
        $label = $line.Substring(0, $labelIndex + 'ADMIN_PASSWORD'.Length)
        $suffix = ''
        $suffixIndex = $line.IndexOf('（', $labelIndex)
        if ($suffixIndex -gt 0) { $suffix = $line.Substring($suffixIndex) }
        $result.Add($label + ' : ***（已脱敏，见 .env.local）' + $suffix)
    }
    return ($result -join "`n")
}

function Read-ChildLogText {
    <#
    .SYNOPSIS
        以正确的编码读取子脚本日志（共享读，允许子进程仍持有句柄）。
    .DESCRIPTION
        子脚本（start-dev.ps1 / stop-dev.ps1）自己会把 [Console]::OutputEncoding 设成 UTF-8，
        但设置失败时（没有控制台句柄等）就会按系统默认代码页写出。固定按 UTF-8 解码时那种
        文件会变成乱码，脱敏匹配（按标签文字）随之失效，口令就又留在磁盘上了。
        因此先用严格 UTF-8 解码，失败再退回系统默认代码页。
    #>
    param([Parameter(Mandatory = $true)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $stream = $null
    try {
        $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        $buffer = New-Object byte[] ([int]$stream.Length)
        if ($buffer.Length -eq 0) { return $null }
        $read = 0
        while ($read -lt $buffer.Length) {
            $chunk = $stream.Read($buffer, $read, $buffer.Length - $read)
            if ($chunk -le 0) { break }
            $read = $read + $chunk
        }
    }
    finally {
        if ($null -ne $stream) { try { $stream.Dispose() } catch { } }
    }

    try { return ([System.Text.UTF8Encoding]::new($false, $true)).GetString($buffer, 0, $read) }
    catch { return ([System.Text.Encoding]::Default).GetString($buffer, 0, $read) }
}

function Invoke-PowerShellScript {
    <#
    .SYNOPSIS
        以独立进程运行仓库内脚本，返回 {ExitCode, Output}。
    .DESCRIPTION
        三个坑一次绕开：
          1. 输出不能用管道捕获 —— 被调用的脚本（start-dev.ps1）会再拉起一个长期运行的
             后台 dev server，孙进程继承管道写端后父进程读不到 EOF，会一直挂住；
          2. 输出也不能直接用 .NET 读文件 —— 孙进程继承了日志文件句柄，普通 ReadAllLines
             会撞上共享冲突，因此这里交给 cmd.exe 做重定向并统一用共享读读取；
          3. Windows PowerShell 5.1 下 Start-Process -PassThru + WaitForExit(ms) 取不到
             ExitCode，而 -Wait 在 PowerShell 7 又会等待整棵进程树（dev server 不停就永不返回），
             所以改用 [System.Diagnostics.Process] + cmd.exe 包装，只等 cmd 本身。
    #>
    param(
        [Parameter(Mandatory = $true)]
        [string]$ScriptPath,
        [string[]]$ScriptArguments = @(),
        [int]$TimeoutMs = 600000
    )

    $logDir = $artifacts.LogDir
    if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($ScriptPath)
    $stdoutFile = Join-Path $logDir ("child-" + $baseName + ".out.log")
    $stderrFile = Join-Path $logDir ("child-" + $baseName + ".err.log")

    $innerCommand = '"' + (Get-PowerShellHostPath) + '" -NoProfile -ExecutionPolicy Bypass -File "' + $ScriptPath + '"'
    foreach ($argument in $ScriptArguments) { $innerCommand += ' ' + (Quote-Argument $argument) }
    $innerCommand += ' > "' + $stdoutFile + '" 2> "' + $stderrFile + '"'

    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $env:ComSpec
    if ([string]::IsNullOrWhiteSpace($startInfo.FileName)) { $startInfo.FileName = 'cmd.exe' }
    $startInfo.Arguments = '/c "' + $innerCommand + '"'
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.WorkingDirectory = $ProjectRoot

    $process = [System.Diagnostics.Process]::Start($startInfo)
    if ($null -eq $process) { throw "无法启动子进程：$ScriptPath" }

    if (-not $process.WaitForExit($TimeoutMs)) {
        try { Stop-ProcessTree -ProcessId $process.Id | Out-Null } catch { }
        throw "子进程执行超时（$TimeoutMs ms）：$ScriptPath"
    }
    $exitCode = $process.ExitCode
    try { $process.Dispose() } catch { }

    $output = @()
    foreach ($logPath in @($stdoutFile, $stderrFile)) {
        $raw = Read-ChildLogText -Path $logPath
        if ([string]::IsNullOrEmpty($raw)) { continue }

        # 磁盘上的副本要脱敏：否则一次性口令会以明文长期留在 .dev-logs 里。
        $masked = Hide-GeneratedPassword -Text $raw
        if ($masked -ne $raw) {
            try {
                $utf8NoBom = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $false
                [System.IO.File]::WriteAllText($logPath, $masked, $utf8NoBom)
            }
            catch {
                Write-Host "      | 警告：无法脱敏 $logPath（$($_.Exception.Message)）" -ForegroundColor Yellow
            }
        }

        # 控制台回显保持原样：一次性口令本来就该在控制台出现一次。
        $output += @($raw -split "`r?`n")
    }

    $clean = @()
    foreach ($line in $output) {
        if ($null -eq $line) { continue }
        $text = [string]$line
        if ($text.Length -eq 0) { continue }
        $clean += $text
    }
    return [pscustomobject]@{ ExitCode = $exitCode; Output = $clean }
}
