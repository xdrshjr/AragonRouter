# AragonRouter 主备部署（dev01 + dev02 + 阿里云负载均衡）

> 这份文档是**操作手册**，不是设计文档。所有命令都假设你已经 `ssh` 到对应机器上、且有 root。
> 目录：`/opt/aragon-router/deploy/ha/`（两台机器上都有同一份）。

---

## 1. 先说清楚这套是什么，不是什么

| | 实际情况 |
|---|---|
| 拓扑 | **主备**（active / standby）：dev01 收全部流量，dev02 常驻待命 |
| 数据 | 两台各自一份 SQLite 文件，dev01 → dev02 **单向**同步快照 |
| 切换 | 应用进程挂掉：nginx `backup` 上游自动接管（见 3.5）。整机宕机：**人工切**（见 4.4） |
| 域名 | 不变，仍是 `https://www.skillrouter.net/`，A 记录指向 dev01 |
| RPO | **约 5 分钟**（同步周期），即切换瞬间最多丢 5 分钟内新产生的会话/日志 |
| RTO | 应用进程挂：秒级自动；整机宕机：人工约 1–2 分钟（含 DNS TTL） |

> **两台都是轻量应用服务器（SWAS）**，不是 ECS。这决定了没有云负载均衡可用，
> 详见第 4 节——那节解释了这个限制、实际能力边界和人工切换卡片。

**为什么不是真双活**：这个项目的数据层是 `node:sqlite` 单文件，路由冷却、轮转游标、
凭证巡检认领、机场同步锁全是**进程内**状态（见 `README.md` §13「单机单进程」）。
两台同时收写流量会直接分叉：同一账号随机 401、Key 只在一边有效、用量日志各半。
真双活必须先换 Postgres + 数据库级租约，那是另一个排期的活。

所以下面所有步骤都围绕一个原则：**同一时刻只有一台机器是"写的那个人"**。

---

## 2. 两台机器

| | dev01（主） | dev02（备） |
|---|---|---|
| 公网 IP | `47.84.198.68` | `47.82.166.177` |
| 内网 IP | `172.17.50.106` | `172.17.50.140` |
| 规格 | 4 vCPU / 7.3 GiB | 2 vCPU / 3.4 GiB |
| 代码 | `/opt/aragon-router` | `/opt/aragon-router` |
| Node | `/opt/node22/bin/node` (v22.23.4) | 同左（整目录复制） |
| 应用 | `aragon-router.service` → `127.0.0.1:3100` | 同左 |
| nginx | 443/80 域名站点 + 8090 + 同机其它站 | 443/80 域名站点 + 8090 |
| 数据 | `/opt/aragon-router/data/aragon.db` | 同左（快照覆盖） |
| 巡检 | `CREDENTIAL_PATROL=on`、`AIRPORT_PATROL=on` | **两个都 off**（见 `standby.env`） |

两台之间已经有 root 免密通道（`ssh aragon-dev01` / `ssh aragon-dev02` 走内网），
下面所有 `ssh aragon-dev02` 都依赖它。

server 端差异只有一点：dev01 上 80/443 的 `default_server` 属于同机的 EcritisAgent，
dev02 是干净机器。域名站点都靠 `server_name` 选中，互不影响。

---

## 3. 数据同步机制（每 5 分钟）

```
dev01  aragon-ha.timer (5min)
        └─ aragon-ha.service → aragon-ha-sync.sh
              1. aragon-snapshot.mjs   VACUUM INTO 一致性快照（WAL 也不会漏事务）
              2. rsync 快照 → dev02:/var/lib/aragon-ha/incoming/aragon.db
              3. ssh dev02 → aragon-ha-apply.sh
                     ├─ PROMOTED / DIVERGED 标记检查（有就拒）
                     ├─ 分叉守卫：备库行数 > 主库行数 → 拒绝覆盖 + 打 DIVERGED 标记
                     ├─ 快照 hash 与上次相同 → 什么都不做（不重启）
                     └─ stop → 换文件 → start → 健康检查 ≤30s
              4. 顺带同步 Let's Encrypt 证书（变了才写，写完 nginx -t + reload）
```

四个刻意设计：

1. **用 `VACUUM INTO` 而不是 `cp`**：WAL 模式下直接复制 `aragon.db` 会丢掉
   `aragon.db-wal` 里已提交的事务。
2. **备库每次换库都要重启应用**：网关持有数据库文件句柄，只换 inode 会让它继续写
   已删除的旧文件，读不到新数据。
3. **行数变了才重启**：主库没变化时整条链路是 no-op（实测同一快照 hash 相同 → 「nothing to do」）。
4. **单向**：同步只从 dev01 推。dev02 永远不反向写 dev01。

### 分叉守卫为什么重要

如果 dev02 曾经被 promote 过、或有人在备机上登录产生了新会话，备库就会拥有主库没有的行。
覆盖 = 永久丢掉那些行。守卫宁愿停下来报警（`/var/lib/aragon-ha/DIVERGED`），
也不猜"大概不要紧"。

### 3.5 第二道防线：dev01 nginx 的 backup 上游（不依赖阿里云）

dev01 的 `aragon_router_app` 上游除了本机 3100，还挂了一个 `backup`：

```nginx
upstream aragon_router_app {
    server 127.0.0.1:3100 max_fails=3 fail_timeout=10s;   # 主
    server 172.17.50.140:8090 backup;                      # 备（dev02 nginx）
    keepalive 32;
}
```

语义是 **active/passive**：只有所有非 backup 服务器都被判死，nginx 才会用 backup。
本机应用挂掉 → 3 次连接失败 → 10 秒内摘除 → 直接转 dev02，**不需要云 API、不需要改 DNS**。

改这个块用 `deploy/ha/add-backup-upstream.py`（幂等，第一次改会留 `.bak-<时间戳>`）：

```bash
sudo python3 /opt/aragon-router/deploy/ha/add-backup-upstream.py
sudo nginx -t && sudo systemctl reload nginx
```

实测（停掉 dev01 应用后连发 4 次请求）：4/4 返回 200，dev02 的
`/var/log/nginx/access.log` 记录了来自 `172.17.50.106` 的这 4 次请求。

三个必须知道的后果：

1. **这条路径下 dev02 是在写自己的库**。等 dev01 恢复、下次同步一推，
   dev02 就会「行数比主库多」→ 分叉守卫直接报警并停下同步。这是**正确行为**
   （宁停不改），但意味着：非计划切换后要按第 6 节走 promote，而不是让它自己混着跑。
2. **dev01 整机挂掉时这道防线无效**，因为 nginx 也在 dev01 上。整机级容灾要靠人工切换（见 4.4）。
3. backup 服务器不参与权重与轮询，正常状态下 dev02 一个包都不收。

---

## 4. 整机容灾：为什么这套没有自动切换

### 4.1 先说到底卡在哪

这两台是**轻量应用服务器**（SWAS），不是 ECS。实测确认了两个硬限制：

```bash
curl -s http://100.100.100.200/latest/meta-data/ram/security-credentials/
# 返回 404 → 轻量服务器不支持挂 RAM 角色，无法给机器一个"云身份"
```

- 轻量应用服务器**不支持 RAM 角色**（元数据里根本没有 `ram/` 目录）
- 轻量应用服务器**不能作为 CLB / SLB 的后端服务器**（CLB 后端只收 ECS 与 ENI）
- 因此：**没有可用的云负载均衡**，也就没有"健康检查自动摘除"这回事

能用的只剩应用层：已配置的 nginx `backup` 上游（见 3.5），它覆盖**应用进程挂掉**，
不覆盖**整机宕机**（因为 nginx 和 dev01 同生共死）。

### 4.2 于是实际能力是这样

| 故障 | 谁接管 | 需要人工吗 |
|---|---|---|
| dev01 的 `aragon-router` 进程挂 | dev01 的 nginx 自动转 dev02 | 不用，已实测 |
| dev01 整机宕机 / 断网 | **没人接管**，站点 502 | **要**，见 4.4 |
| dev02 挂 | 无影响（它不收流量） | 不用 |

好消息：两台内网互通（0.5ms），所以人工切换只需要改 DNS 指到 dev02，不需要搬数据。

### 4.3 先做的一件小事：把 TTL 降到 60 秒

现在 `www.skillrouter.net` 的 TTL 是 **600 秒**，意味着改完 DNS 后最多 10 分钟才全网生效——
真出事时这 10 分钟都在 502。改成 60 秒后切换只需 1 分钟。

控制台操作（我没有你的域名控制台权限，这步要你自己点）：

**云解析 DNS → `skillrouter.net` → 解析设置** → 找到这两条 A 记录：

| 主机记录 | 当前值 | TTL |
|---|---|---|
| `www` | `47.84.198.68` | 600 → **改成 60** |
| `@` | `47.84.198.68` | 600 → **改成 60** |

> 如果走的是"轻量应用服务器 → 域名"绑定的方式，在那里改 TTL 也可以，效果一样。

### 4.4 人工切换卡片（出事时照着敲）

**判断依据**：`curl -I https://www.skillrouter.net/` 返回 502 或超时，且下面这条不通：

```bash
ssh root@47.84.198.68 'systemctl is-active aragon-router'    # 连不上或 inactive
```

确认 dev01 真的挂了，按顺序执行三步：

```bash
# ① 在 dev02 上把自己升级成主（打开巡检、写 PROMOTED 标记、重启、自检）
ssh root@47.82.166.177 'sudo bash /opt/aragon-router/deploy/ha/aragon-ha-promote.sh --yes'

# ② 去阿里云云解析，把 www 和 @ 两条 A 记录改成 47.82.166.177
#    （就是上面 4.3 那两条记录，值换成 dev02 的公网 IP）

# ③ 等 60 秒后验证
curl -I https://www.skillrouter.net/
```

**dev01 修好之后不要直接开**。先按 6.3 节重新对齐数据再回切，否则两台数据会打架。

---

## 5. 日常操作

### 5.1 更新部署（发布新版本）

代码不在 git 里，流程是「源码送上去 → 一次构建 → 分发两台」：

```bash
# 1) 本地 → dev01（Windows 上，在仓库根目录执行；node_modules/.next/data 不传）
rsync -av --delete \
  --exclude 'node_modules/' --exclude '.next/' --exclude 'data/' \
  --exclude '.git/' --exclude '.env.local' \
  ./ root@47.84.198.68:/opt/aragon-router/

# 2) dev01 上一次构建 + 分发 + 先重启备机再重启主机
ssh root@47.84.198.68 'sudo bash /opt/aragon-router/deploy/ha/aragon-ha-release.sh'
```

`aragon-ha-release.sh` 的顺序是刻意的：**先重启备机**，备机起不来就直接停手，
主库一个包都不动。可用开关：

| 开关 | 作用 |
|---|---|
| `--skip-tests` | 不跑单测 |
| `--no-build` | 只分发+重启（改过 `.env.local` 或只同步了数据时用） |
| `--dry-run` | 只打印将要做什么 |

### 5.2 看状态

```bash
# 在 dev01
sudo bash /opt/aragon-router/deploy/ha/aragon-ha-sync.sh --status
# 在 dev02
sudo bash /opt/aragon-router/deploy/ha/aragon-ha-apply.sh --status

systemctl list-timers aragon-ha.timer       # 下次同步时间
journalctl -u aragon-ha.service -n 30       # 同步历史
```

### 5.3 手动触发一次同步

```bash
sudo systemctl start aragon-ha.service      # 或 sudo bash .../aragon-ha-sync.sh
```

### 5.4 演练分叉守卫

`divergence-drill.mjs` 只用来演练 3 节那个守卫，不是部署的一部分：

```bash
# dev02 上造一条"主库没有"的行
sudo /opt/node22/bin/node --no-warnings /opt/aragon-router/deploy/ha/divergence-drill.mjs insert
# dev01 上推一次同步 —— 预期被拒（exit 20），dev02 出现 DIVERGED 标记
sudo bash /opt/aragon-router/deploy/ha/aragon-ha-sync.sh
# 复原
sudo /opt/node22/bin/node --no-warnings /opt/aragon-router/deploy/ha/divergence-drill.mjs clear   # 在 dev02
sudo rm -f /var/lib/aragon-ha/DIVERGED /var/lib/aragon-ha/DIVERGED.counts.json                     # 在 dev02
```

---

## 6. 故障切换（真实切换）

### 6.1 如果是 dev01 挂了

分两种情况，别混：

**(a) 只有应用进程挂了**（`systemctl is-active aragon-router` → `failed`/`inactive`，但机器能 ssh 进去）

nginx 的 `backup` 上游已经在接管，站点仍然可用，**不需要改 DNS**。但 dev02 此时是在写自己的库，
必须尽快 promote，否则同步一推就会触发分叉守卫：

```bash
ssh root@47.82.166.177 'sudo bash /opt/aragon-router/deploy/ha/aragon-ha-promote.sh --yes'
```

**(b) 整机挂 / 连不进去**

没人接管，站点 502。按 **4.4 人工切换卡片**执行（promote + 改 DNS）。
这一步没有云负载均衡能代劳——原因见 4.1。

两种情况补救后，dev01 恢复时都要先 fence：

```bash
# dev01 能 ssh 进来后执行
sudo bash /opt/aragon-router/deploy/ha/aragon-ha-fence.sh --yes
```

**跳过 ② 会怎样**：dev01 一重启就带着 5 分钟前的旧数据重新对公网服务，
并且继续往已经 promote 的 dev02 推快照——同一账号在两台看到两个世界。
fence 会 `disable` 掉 `aragon-router.service` 和 `aragon-ha.timer`，重启也不复活，
同时真的写一个 `FENCED` 标记。

### 6.2 如果是计划内维护（主备正常切换）

```bash
# ① dev01 上先停同步（别让快照把 dev02 的计划内改动冲掉）
sudo systemctl stop aragon-ha.timer

# ② 手动补一次同步，把 RPO 压到 0
sudo bash /opt/aragon-router/deploy/ha/aragon-ha-sync.sh

# ③ dev02 上 promote
sudo bash /opt/aragon-router/deploy/ha/aragon-ha-promote.sh --yes

# ④ 等负载均衡健康检查把 dev01 判死（或直接在控制台把 dev01 摘掉）后
#    在 dev01 上 fence
sudo bash /opt/aragon-router/deploy/ha/aragon-ha-fence.sh --yes
```

### 6.3 回切（dev02 → dev01）

这台架构没有"自动回切"。回切就是**反向做一次**：

1. dev01 上清掉 `FENCED`，按 standby 配置（`CREDENTIAL_PATROL=off`、`AIRPORT_PATROL=off`），
   并确认没有 `PROMOTED` 标记。
2. 从 dev02 推一次快照到 dev01（注意方向反了，命令要手工写）：
   ```bash
   # 在 dev02
   sudo /opt/node22/bin/node /opt/aragon-router/deploy/ha/aragon-snapshot.mjs \
        /opt/aragon-router/data/aragon.db /var/lib/aragon-ha/aragon.db.snapshot
   sudo rsync -a /var/lib/aragon-ha/aragon.db.snapshot \
        aragon-dev01:/var/lib/aragon-ha/incoming/aragon.db
   sudo ssh aragon-dev01 'bash /opt/aragon-router/deploy/ha/aragon-ha-apply.sh \
        /var/lib/aragon-ha/incoming/aragon.db'
   ```
3. dev01 上 `systemctl enable --now aragon-router`，把巡检开关改回 `on`，
   删掉 dev02 的 `PROMOTED` 标记并把 dev02 的巡检改回 `off`。
4. 恢复同步方向（dev01 → dev02）：
   ```bash
   sudo systemctl enable --now aragon-ha.timer   # 在 dev01
   ```

> 回切不自动化是刻意的：自动回切会在"新的主其实更旧"时把好数据冲掉。
> 这一步必须有人看着。

---

## 7. 已知边界（先说清楚，别踩了才问）

1. **RPO 5 分钟**。嫌长可以改 `aragon-ha.timer` 的 `OnUnitActiveSec`，代价是备机重启更频繁
   （每次换库都要重启应用）。
2. **切换瞬间最近 5 分钟内的登录态会丢**，用户重新登录即可；API Key 不受影响（只要它早于上次同步）。
3. **两台不是同一份数据**。主备设计下这不是 bug，但意味着：**绝对不要让两台同时收写流量**。
4. **dev02 巡检关闭**。promote 之后必须手动打开（`aragon-ha-promote.sh` 会自动改）。
5. **证书靠 dev01 续**。certbot 只在 dev01 上（HTTP-01 走那里）。dev02 的证书由同步任务复制过去；
   如果 dev01 长期下线，dev02 的证书到期前需要单独续（届时 DNS 已指到 dev02，
   可以给它单开 HTTP-01，用现成的 `/var/www/skillrouter-acme` webroot）。
6. **机场出网（mihomo）两台都没装**。dev01 现在也没装 mihomo，`AIRPORT_CORE` 未启用，
   出网走内置直连。要用 mihomo 的话两台都要装，否则切过去出网行为就变了。
7. **dev02 只有 2 vCPU / 3.4 GiB**，是 dev01 的一半。它顶得住平时流量，但不适合长期当主力；
   若 dev01 长期不可用，建议升配 dev02。
