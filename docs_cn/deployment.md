# 部署

- [简介](#introduction)
- [为生产环境构建](#building-for-production)
- [服务器上需要放置哪些文件](#what-goes-on-the-server)
- [环境配置](#environment-configuration)
- [运行服务器](#running-the-server)
    - [优雅停机](#stopping-gracefully)
    - [位于负载均衡器之后](#behind-a-load-balancer)
    - [健康检查](#health-checks)
    - [限制连接数](#limiting-connections)
- [运行数据库迁移](#running-migrations)
- [队列处理器与任务调度器](#queue-workers-and-the-scheduler)
- [部署到 Laravel Cloud](#deploying-to-laravel-cloud)

<a name="introduction"></a>
## 简介

当你准备将应用交付给真实用户使用时，需要为生产环境进行构建、配置生产环境变量，并让 Web 服务器、队列处理器和调度器持续稳定运行。本指南将带你逐一完成这些步骤。如果你不想自己维护服务器，可以直接跳到 [Laravel Cloud](#deploying-to-laravel-cloud)——这是上线和扩展 Laravel Rust 应用最快捷的方式。

<a name="building-for-production"></a>
## 为生产环境构建

你的应用会编译为单个二进制文件，并且数据库迁移也会一并编译进去。请使用 Release 模式构建后端，同时构建前端资源：

```shell
cargo build --release
npm run build
```

Cargo 会将二进制文件输出到 `target/release/` 目录下，文件名与你的项目名一致，例如 `target/release/example-app`。Release 构建耗时比开发构建更长，但运行速度要快得多，因此生产环境务必部署 Release 构建产物。

如果你使用了 Inertia [服务端渲染（SSR）](https://inertiajs.com/docs/v3/advanced/server-side-rendering)，请改用 `npm run build:ssr` 进行构建，并在生产环境中设置 `INERTIA_SSR=true`。

<a name="what-goes-on-the-server"></a>
## 服务器上需要放置哪些文件

虽然二进制文件已经包含了所有 Rust 代码，但应用在运行时仍需读取部分目录。请在服务器上的二进制文件同级目录中放置以下内容：

- `public/`：存放 `npm run build` 输出到 `public/build/` 的前端资源
- `resources/views/`：存放你的[视图](views.md)以及所有页面共用的根视图
- `storage/`：应用运行时写入文件的目录，如上传文件和日志文件
- `bootstrap/ssr/`：如果启用了服务端渲染，则需包含此目录

请在包含 `public/`、`resources/` 和 `storage/` 的应用根目录下启动二进制文件。如果进程管理器是从其他路径启动应用的，请将 [`APP_BASE_PATH`](configuration.md#the-base-path) 设置为应用的根目录路径。

> [!NOTE]
> 本地的 `storage/` 目录仅属于单台服务器，且许多托管平台会在每次重新部署时清空它。在生产环境中，建议将上传文件保存在 [Laravel Cloud 对象存储](filesystem.md#laravel-cloud-object-storage)或 [S3 兼容磁盘](filesystem.md#s3-compatible-disks)中。

<a name="environment-configuration"></a>
## 环境配置

生产环境需要一套独立的配置，可以通过服务器上的 `.env` 文件提供，也可以直接在托管平台的环境变量中设置。至少应包含以下配置：

```ini
APP_ENV=production
APP_DEBUG=false
APP_KEY=base64:...
APP_URL=https://example.com
DATABASE_URL=postgres://app:secret@db.internal/example
```

请勿在生产环境沿用本地开发密钥。在 [Laravel Cloud](#deploying-to-laravel-cloud) 上，每个环境都会自动获得专属密钥；在自有服务器上，可以运行 `./example-app key:generate --show` 生成新密钥。随着应用不断发展，[配置指南](configuration.md)会指导你如何添加自定义配置并在代码中读取它们。

> [!WARNING]
> 在生产环境中请务必将 `APP_DEBUG` 设为 `false`。开启调试模式后，服务器错误会渲染出包含错误详情、原因、路由和请求信息的页面，任何访问者都能看到。

<a name="running-the-server"></a>
## 运行服务器

不带任何参数运行二进制文件即可启动应用服务：

```shell
./example-app
```

服务器默认监听 `127.0.0.1:8000`。在容器中或需要接收来自其他机器连接的场景下，请改为监听所有网卡接口：

```ini
SERVER_HOST=0.0.0.0
SERVER_PORT=8000
```

建议在进程管理器（如 systemd 或容器平台）的托管下运行服务器，以便随机器自启并在异常退出时自动重启。部署新版本时，只需替换二进制文件并重启进程即可。

<a name="stopping-gracefully"></a>
### 优雅停机

当进程管理器向旧服务器发送 `SIGTERM` 信号（或者你按下 Ctrl+C）时，Laravel 会停止接收新连接，并给予正在处理中的请求一定时间完成响应。等待时长由 `SERVER_SHUTDOWN_TIMEOUT` 控制，默认为 20 秒。超时后仍在运行的请求将收到 `503` 响应。请将该值设置得比进程管理器的强制终止宽限期更短，以确保服务器在被强杀前能够干净退出。

在停机期间，[事件流（Event Streams）](responses.md#event-streams)会立即关闭，以便浏览器重连到新实例；[周期任务（Ticks）](tasks.md#ticks)会停止调度新的执行，而所有标记了 `run_on_shutdown` 的任务会在活跃请求和[托管后台任务](tasks.md#managed-background-work)全部结束后执行最后一次。

<a name="behind-a-load-balancer"></a>
### 位于负载均衡器之后

大多数生产服务器都位于负责处理 HTTPS 的负载均衡器之后。请告知 Laravel 信任该负载均衡器，这样 `request.ip()` 才能返回真实的客户端 IP，应用生成的 URL 也才会以 `https://` 开头：

```rust
// src/app.rs
.with_middleware(|middleware, _| {
    middleware.trust_proxies(["10.0.0.0/8"]);
})
```

如果不确定该填写哪些地址，请参阅中间件指南中的[信任代理](middleware.md#trusting-proxies)一节，其中介绍了如何查找负载均衡器的 IP 段，以及在何种情况下可以安全地信任所有代理。

<a name="health-checks"></a>
### 健康检查

负载均衡器和监控服务通常需要判断应用是否正常运行。你的应用会在 `/up` 路径响应请求，一旦启动就绪即返回 `200` 状态码。请将负载均衡器的健康检查指向该 URL。如果 `/up` 与你的业务路由冲突，或者负载均衡器要求使用其他路径，请参阅[路由指南](routing.md#the-health-route)了解如何修改。

<a name="limiting-connections"></a>
### 限制连接数

默认情况下，Laravel 最多同时接受 8,192 个并发 TCP 连接（包含空闲的 keep-alive 长连接以及打开的[事件流](responses.md#event-streams)），以防止突发流量尖峰或大量慢速客户端耗尽服务器内存。一旦达到上限，新连接将排队等待直到有旧连接关闭。

默认值适用于大多数应用，但你可以通过 `SERVER_MAX_CONNECTIONS` 环境变量进行调整：

```ini
SERVER_MAX_CONNECTIONS=2048
```

在内存受限的服务器（如 512 MB 容器）上可以调低该上限；如果你的应用需要同时维持数千个长连接，则可以适当调高。将其设为 `SERVER_MAX_CONNECTIONS=0` 可完全禁用连接数限制。

<a name="running-migrations"></a>
## 运行数据库迁移

每次部署时，请在新版本开始接收请求之前先运行[数据库迁移](migrations.md)。在生产环境中，`migrate` 命令在执行前会要求人工确认，因此在部署脚本中请传入 `--force` 参数：

```shell
./example-app migrate --force
```

如果你部署了多台服务器，只需在其中一台上运行 `migrate` 即可。在 [Laravel Cloud](#deploying-to-laravel-cloud) 上你无需自行协调：只需将 `example-app migrate --force` 写入部署命令，无论有多少个实例，Cloud 每次部署都会只运行一次。

<a name="queue-workers-and-the-scheduler"></a>
## 队列处理器与任务调度器

如果你的应用会分发[队列任务](queues.md)，请在进程管理器下与 Web 服务器并行运行至少一个队列处理器：

```shell
./example-app queue:work
```

队列处理器运行的是编译时的代码，因此每次部署新版本时，都需要像重启服务器一样重启所有队列处理器。

如果应用包含[定时调度任务](scheduling.md)，请添加一条每分钟运行一次调度器的 cron 记录：

```shell
* * * * * cd /path/to/example-app && ./example-app schedule:run >> /dev/null 2>&1
```

如果调度中包含[亚分钟级任务](scheduling.md#sub-minute-tasks)，请在新构建部署到位后运行一次 `schedule:interrupt`，以便立即终止正在循环执行旧版本任务的 `schedule:run` 进程，避免它一直运行到本分钟结束：

```shell
./example-app schedule:interrupt
```

<a name="deploying-to-laravel-cloud"></a>
## 部署到 Laravel Cloud

[Laravel Cloud](https://laravel.com/cloud) 是 Laravel 官方团队打造的全托管平台，也是发布和扩展 Laravel Rust 应用的最佳方式。只需将代码推送到 Git，Cloud 就会自动构建应用、运行迁移，并以零停机时间完成新版本上线。

Cloud 为你接管了生产环境中最难妥善处理的各项基础设施：

- 随流量自动伸缩的[自动扩缩容](https://laravel.com/cloud/docs/compute#autoscaling)，以及应用空闲时的[缩容至零（Scale-to-zero）](https://laravel.com/cloud/docs/compute#scale-to-zero)，让你只为实际使用付费
- 为每个 Pull Request 自动提供[预览环境](https://laravel.com/cloud/docs/preview-environments)
- 托管的 [MySQL](https://laravel.com/cloud/docs/resources/databases/laravel-mysql) 和 [Postgres](https://laravel.com/cloud/docs/resources/databases/postgres) 数据库，以及 [Valkey](https://laravel.com/cloud/docs/resources/caches/valkey) 缓存
- 工作进程随待处理任务量自动扩展的[托管队列](https://laravel.com/cloud/docs/queues)
- 内置的[任务调度器](https://laravel.com/cloud/docs/scheduled-tasks)，即使应用已缩容至零，也能准时唤醒并执行定时任务
- 用于存放应用文件的[对象存储](https://laravel.com/cloud/docs/resources/object-storage)
- 托管的 [WebSocket 服务器](https://laravel.com/cloud/docs/resources/websockets)
- 开箱即用的 HTTPS、全球[边缘网络](https://laravel.com/cloud/docs/network)、[日志](https://laravel.com/cloud/docs/logs)和[指标监控](https://laravel.com/cloud/docs/metrics/overview)，全程零配置

Laravel 原生适配在 Cloud 上运行。当应用在 Cloud 启动时，会自动监听 Cloud 分配的地址和端口，无需设置 `SERVER_HOST` 或 `SERVER_PORT`，且每个环境都会自动分配独立的 `APP_KEY`。创建 Cloud 环境时，只需将前端构建命令填入构建命令（Build commands），将迁移命令填入部署命令（Deploy commands）：

```shell
# Build commands
cargo build --release
npm ci && npm run build

# Deploy commands
example-app migrate --force
```

Cloud 会运行你的二进制文件来提供服务。若要使用队列任务，请启用 `sqs` feature 并将 `QUEUE_CONNECTION=cloud` 设为使用 Cloud 的[托管队列](queues.md#laravel-cloud)。对于[广播](broadcasting.md)，请使用 Cloud 托管的 Reverb，而不要在生产环境中运行本地的 [`reverb:start`](websockets.md) 服务器。

应用日志、定时任务输出以及上报的服务器错误都会自动流式传输到 Cloud 的[日志](https://laravel.com/cloud/docs/logs)页面。

Cloud 也会自动运行你的[定时调度任务](scheduling.md)，无需手动维护 cron。只需按照 Cloud [定时任务指南](https://laravel.com/cloud/docs/scheduled-tasks)开启环境 App 集群上的 **Scheduler** 开关，Cloud 就会每分钟执行一次 `schedule:run`。当环境运行多个实例时，请使用 [`on_one_runner`](scheduling.md#running-on-one-runner) 标记只应执行一次的任务，并将 `CACHE_STORE` 设置为所有实例共享的存储（例如 `database`）。

要部署你的第一个应用，请[开始使用 Laravel Cloud](https://laravel.com/cloud)。
