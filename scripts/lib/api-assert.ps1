#Requires -Version 5.1
<#
 断言原语（scripts/test-api.ps1 用点号引入，函数进入同一作用域）。

 为什么单独成文件：test-api.ps1 一度超过 .claude-index/config.md 的 MAX_FILE_LINES=1000，每加一条
 断言都会把主流程推得更难读。这里只放断言原语；统计窗口的换算留在 test-api.ps1 的 [18] 步骤里，
 因为它要同时看 /api/admin/stats 的 series 桶与 /api/admin/logs 的分页，属于主流程编排。

 调用方式：test-api.ps1 用点号引入（. scripts/lib/api-assert.ps1），函数进入同一作用域，
 因此这些函数看到的 $script:* 变量与调用方完全一致。
#>

function Assert-True {
    param(
        [bool]$Condition,
        [Parameter(Mandatory = $true)]
        [string]$Message
    )
    if (-not $Condition) { throw $Message }
}

function Assert-Equal {
    param(
        $Expected,
        $Actual,
        [Parameter(Mandatory = $true)]
        [string]$What
    )
    if ($Expected -ne $Actual) {
        throw "$What 期望 [$Expected]，实际 [$Actual]"
    }
}

function Assert-Contains {
    param(
        [string]$Haystack,
        [string]$Needle,
        [Parameter(Mandatory = $true)]
        [string]$What
    )
    if ([string]::IsNullOrEmpty($Haystack) -or -not $Haystack.Contains($Needle)) {
        throw "$What 中未找到 [$Needle]"
    }
}

function Assert-NotContains {
    param(
        [string]$Haystack,
        [string]$Needle,
        [Parameter(Mandatory = $true)]
        [string]$What
    )
    if (-not [string]::IsNullOrEmpty($Haystack) -and $Haystack.Contains($Needle)) {
        throw "$What 中泄漏了 [$Needle]"
    }
}

function Assert-Match {
    param(
        [string]$Value,
        [string]$Pattern,
        [Parameter(Mandatory = $true)]
        [string]$What
    )
    if ([string]::IsNullOrEmpty($Value) -or -not ($Value -match $Pattern)) {
        throw "$What 不匹配 [$Pattern]，实际为 [$Value]"
    }
}

function ConvertFrom-JsonSafe {
    param(
        [string]$Text,
        [Parameter(Mandatory = $true)]
        [string]$What
    )
    if ([string]::IsNullOrWhiteSpace($Text)) { throw "$What 的响应体为空" }
    try {
        return ($Text | ConvertFrom-Json)
    }
    catch {
        $preview = $Text
        if ($preview.Length -gt 200) { $preview = $preview.Substring(0, 200) }
        throw "$What 的响应不是合法 JSON：$preview"
    }
}
