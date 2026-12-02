# 安装

- [认识 Laravel](#meet-laravel)
- [创建应用](#creating-an-application)
    - [安装 Laravel CLI](#installing-the-laravel-cli)
    - [创建你的应用](#creating-your-application)
    - [数据库与迁移](#databases-and-migrations)
    - [运行应用](#running-the-application)
- [在生产环境运行](#running-in-production)
    - [健康检查](#health-checks)
- [部署到 Laravel Cloud](#deploying-to-laravel-cloud)
- [下一步](#next-steps)

<a name="meet-laravel"></a>
## 认识 Laravel

> [!WARNING]
> Laravel for Rust 目前处于 Beta 阶段。1.0 之前的版本可能会包含 API 和配置上的破坏性变更。

Laravel for Rust 是一个全栈 Web 应用框架。它开箱即用地提供了每个 Web 应用都需要的路由、中间件、Session 会话、数据库工具、队列以及测试辅助工具，让你能够专注于业务逻辑本身。

Laravel 基于 [Axum](https://docs.rs/axum) 和 [Tokio](https://tokio.rs) 构建，具备稳固的全异步底层：只需少量线程即可服务数以千计的并发请求，正在等待数据库或其他服务的请求绝不会阻塞其余请求。在此基础上，Laravel 提供了丰富且完善的全栈特性，涵盖用户认证、表单验证、队列、邮件、消息通知和广播等，助你轻松构建大型应用。

<a name="creating-an-application"></a>
## 创建应用

在创建你的第一个 Laravel 应用之前，请先在机器上安装 Rust、Node.js 和 Git。

Laravel 需要 Rust 1.99 或更高版本。如果你尚未安装 Rust，可以使用 Rust 官方安装工具 [rustup](https://rustup.rs) 进行安装：

```shell
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

在 Windows 上，请从 [rustup.rs](https://rustup.rs) 下载安装程序。如果你已经安装了 Rust，请运行 `rustup update` 以更新到最新的稳定版。

应用的前端使用 Node.js 构建。请从 [Node.js 官网](https://nodejs.org/en/download) 下载 LTS 长期支持版本（网站提供了 macOS 和 Windows 的图形化安装程序）。大多数系统已自带 Git；如果没有，请从 [Git 官网](https://git-scm.com/downloads) 下载安装。

<a name="installing-the-laravel-cli"></a>
### 安装 Laravel CLI

Laravel CLI 用于创建新应用以及运行应用的各种命令。在 macOS 和 Linux 上，使用以下命令安装：

```shell
curl -fsSL https://laravel.com/install.sh | sh
```

在 Windows 上，请在 PowerShell 中运行以下命令：

```powershell
powershell -ExecutionPolicy Bypass -c "irm https://laravel.com/install.ps1 | iex"
```

安装程序会将 `laravel` 命令放入 `~/.laravel/bin` 并将其添加到你的 `PATH` 环境变量中，因此请打开一个新的终端再使用该命令。当 CLI 发布新版本时，`laravel new` 会提示你并询问是否自动更新。

#### 解决 PATH 冲突

[Laravel Herd](https://herd.laravel.com) 以及旧版基于 Composer 的 Laravel 安装器也提供了 `laravel` 命令。如果你安装过其中之一，请打开新终端并检查 Shell 优先找到的是哪个可执行文件：

```shell
laravel --version
```

正常输出应以 `Laravel CLI` 开头。如果打印的是另一个安装器的版本，说明 `PATH` 中有其他目录排在 `~/.laravel/bin` 之前。你可以在 macOS 和 Linux 上运行 `which -a laravel`，或在 Windows PowerShell 中运行 `Get-Command laravel -All`，查看 `PATH` 中所有的 `laravel` 可执行文件。

若要在 macOS 和 Linux 上让新的 Laravel CLI 优先被调用，请将安装程序添加到 Shell 配置文件（如 `~/.zshrc` 或 `~/.bashrc`）中的 `PATH` 行移动到所有 Herd 或 Composer 的 `PATH` 条目之后。如果你不再需要通过 Composer 安装的旧版安装器，也可以运行 `composer global remove laravel/installer` 将其移除。在 Windows 上，请在用户环境变量 `Path` 中将 `%USERPROFILE%\.laravel\bin` 移至 Herd 或 Composer 目录之上。完成后打开新终端，再次运行 `laravel --version` 进行确认。

<a name="creating-your-application"></a>
### 创建你的应用

现在可以使用 `laravel new` 创建应用了。当系统询问你想使用的语言时，选择 Rust。如果你想跳过交互式提问（例如在脚本中执行），可以传入 `--rust` 参数：

```shell
laravel new example-app
cd example-app
```

CLI 会在 `example-app` 目录中下载一个新应用、创建 `.env` 文件、安装前端依赖并完成编译，确保你的第一条命令可以立即运行。新建的应用已预配置好 [Inertia](inertia.md)、React、TypeScript、Tailwind 以及 [Vite Plus](https://viteplus.dev/)。

CLI 还会自动生成应用的加密密钥，并将其写入 `.env` 中的 `APP_KEY`。该密钥用于加密 Cookie 和 Session，请务必妥善保密。如果日后需要更换密钥，请参阅[密钥轮换指南](encryption.md#gracefully-rotating-encryption-keys)。

`.env` 文件保存了本地机器与服务器之间有所差异的配置，例如数据库连接 URL 和 API 密钥。由于其中包含敏感凭据，切勿将其提交到版本控制中。[配置指南](configuration.md)详细介绍了 `.env` 以及 `src/config/` 中的配置文件。

> [!NOTE]
> 无论你的项目取什么名字，应用库（library）的名称始终为 `app`，因此你的导入语句都以 `app::` 开头。如需重命名项目，只需修改 `Cargo.toml` 中 `[package]` 下的 `name` 字段即可。

<a name="databases-and-migrations"></a>
### 数据库与迁移

应用需要将用户、队列任务等数据存储在数据库中，因此在启动应用前请先配置好数据库。新应用默认使用 PostgreSQL，我们也建议在开发阶段使用与生产环境相同的数据库，以确保查询、迁移和测试的行为完全一致。默认情况下，`.env` 文件会连接本地名为 `laravel` 的 PostgreSQL 数据库：

```ini
DB_CONNECTION=postgres
DATABASE_URL=postgres://postgres@127.0.0.1/laravel
```

> [!NOTE]
> 如果你本地尚未安装 PostgreSQL，可以使用 [DBngin](https://dbngin.com/)（macOS 和 Windows）或 [Postgres.app](https://postgresapp.com/)（macOS），只需点击几下即可启动本地 PostgreSQL 服务。

你可以根据自己的数据库修改这些默认配置，详见[数据库指南](database.md#configuration)。随后在应用根目录下运行[数据库迁移](migrations.md)，创建 `users`、`sessions` 和队列表：

```shell
laravel migrate
```

如果目标数据库尚未存在，`migrate` 会主动询问是否为你创建。

你也可以改用 SQLite 或 MySQL。只需在 `Cargo.toml` 中将 `laravel-rust` 的 `database-postgres` feature 替换为 `database-sqlite` 或 `database-mysql`，然后在 `.env` 中配置对应的数据库连接即可：

```ini
DB_CONNECTION=sqlite
DATABASE_URL=sqlite://storage/app/database.sqlite?mode=rwc
```

`?mode=rwc` 选项指示 SQLite 在应用首次连接时自动创建数据库文件。应用的[迁移](migrations.md)适用于所有受支持的数据库。

<a name="running-the-application"></a>
### 运行应用

接下来使用 `laravel dev` 启动应用，它会同时启动应用服务、队列处理器（queue worker）以及 Vite Plus：

```shell
laravel dev
```

应用启动后，在浏览器中访问 `http://127.0.0.1:8000` 即可看到欢迎页面。当你修改 Rust 代码或 `.env` 文件时，应用会自动重新编译并重启，待服务端就绪后浏览器页面也会自动刷新。

在 Vite 运行期间，前端代码的修改会通过热更新（Hot Reloading）实时反映在浏览器中；修改 `resources/views/` 下的模板时，页面也会自动刷新。

应用还自带了许多控制台命令，例如用于[列出所有路由](routing.md#listing-your-routes)的 `route:list`。你可以在应用根目录或其任意子目录下通过 `laravel` 命令来运行它们。CLI 会先编译你的应用，且仅在构建失败时才显示编译器输出：

```shell
laravel route:list
```

要查看应用包含的所有命令，请运行 `laravel list`。

如需检查前端代码格式、Lint 规则和类型，请运行 `npm run check`；要自动应用可修复的问题，请运行 `npm run check:fix`。

<a name="running-in-production"></a>
## 在生产环境运行

当你准备验证应用在生产环境下的运行效果时，请先停止 Vite，构建前端资源，然后以 Release 模式运行应用：

```shell
npm run build
cargo run --release
```

如果你使用了 Inertia [服务端渲染（SSR）](https://inertiajs.com/docs/v3/advanced/server-side-rendering)，请设置 `INERTIA_SSR=true` 并改用 `npm run build:ssr` 构建，然后在运行应用的同时启动 `node bootstrap/ssr/app.js`。

当你准备将应用部署到服务器时，[部署指南](deployment.md)会一步步引导你完成生产环境的构建、配置与运行。

> [!WARNING]
> 部署前请务必确认 `APP_ENV` 为 `production` 且 `APP_DEBUG` 为 `false`。开启调试模式后，服务器错误会渲染出包含错误详情、原因、路由和请求信息的页面，任何访问者都能看到。

<a name="health-checks"></a>
### 健康检查

负载均衡器和在线状态监控工具通常需要一种方式来判断应用是否正在运行。你的应用会在 `/up` 路径响应健康检查，一旦应用启动完成即返回 `200` 状态码。该路由在 `src/app.rs` 中注册，你可以在此修改它的路径：

```rust
.with_routing(|routing, _| {
    routing
        .web(routes::web::routes)
        .api(routes::api::routes)
        .health("/up");
})
```

将你的负载均衡器或监控服务指向这个 URL 即可。[路由指南](routing.md#the-health-route)介绍了健康检查路由具体会检测哪些内容。

<a name="deploying-to-laravel-cloud"></a>
## 部署到 Laravel Cloud

当你准备将 Laravel Rust 应用正式面向真实用户上线时，[Laravel Cloud](https://laravel.com/cloud) 是最佳的运行平台。Laravel Cloud 是 Laravel 官方团队打造的全托管部署平台，每次推送代码到 Git 时都会自动部署你的应用，并提供以下特性：

- 随流量自动伸缩的[自动扩缩容](https://laravel.com/cloud/docs/compute#autoscaling)，以及应用空闲时的[缩容至零（Scale-to-zero）](https://laravel.com/cloud/docs/compute#scale-to-zero)，真正做到按需付费
- 为每个 Pull Request 自动创建[预览环境](https://laravel.com/cloud/docs/preview-environments)
- 托管的 [MySQL](https://laravel.com/cloud/docs/resources/databases/laravel-mysql) 和 [Postgres](https://laravel.com/cloud/docs/resources/databases/postgres) 数据库，以及 [Valkey](https://laravel.com/cloud/docs/resources/caches/valkey) 缓存
- 工作进程数随待处理任务量自动扩展的[托管队列](https://laravel.com/cloud/docs/queues)
- 用于存放应用文件的[对象存储](https://laravel.com/cloud/docs/resources/object-storage)
- 托管的 [WebSocket 服务器](https://laravel.com/cloud/docs/resources/websockets)

要部署你的应用，请[开始使用 Laravel Cloud](https://laravel.com/cloud)。

<a name="next-steps"></a>
## 下一步

现在你的应用已经运行起来了，接下来可以阅读以下指南，了解 Laravel 应用的各个组成部分是如何协同工作的：

- [开发环境](development.md)
- [配置](configuration.md)
- [目录结构](structure.md)
- [请求生命周期](lifecycle.md)

熟悉基础知识后，就可以正式开始构建应用了。下面这些指南涵盖了大多数应用最先用到的核心功能——从定义路由、验证输入到数据存储与测试：

- [路由](routing.md)
- [表单验证](validation.md)
- [数据库](database.md)
- [模型](models.md)
- [Inertia](inertia.md)
- [测试](testing.md)
