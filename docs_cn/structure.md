# 目录结构

- [简介](#introduction)
- [根目录](#the-root-directory)
    - [`resources` 目录](#the-resources-directory)
    - [`storage` 目录](#the-storage-directory)
    - [`tests` 目录](#the-tests-directory)
- [`src` 目录](#the-src-directory)
    - [配置应用](#configuring-your-application)
    - [路由、处理器与中间件](#routes-handlers-and-middleware)
    - [模型](#models)
    - [配置文件](#config-files)
    - [控制台命令与任务调度](#console-commands-and-the-schedule)
    - [事件与监听器](#events-and-listeners)
    - [添加自定义模块](#adding-your-own-modules)

<a name="introduction"></a>
## 简介

新建的 Laravel 应用已经为你的路由、处理器、模型和页面组件安排好了清晰的位置，这样无论是你、你的队友，还是协助你编写代码的 AI Agent，都能一眼找到各部分代码所在。

在开发过程中，还会生成一些被 Git 忽略的路径：Cargo 在 `target/` 中的构建输出、`node_modules/`、Vite 构建到 `public/build/` 中的资源、位于 `bootstrap/ssr/` 的 SSR 打包产物，以及你的 `.env` 文件。

<a name="the-root-directory"></a>
## 根目录

| 路径 | 用途 |
| --- | --- |
| `Cargo.toml` | 项目的名称、依赖项，以及框架的 [Cargo features](database.md#drivers)（例如数据库驱动）。 |
| `build.rs` | 当你新增迁移文件时自动触发重新编译，因为迁移会直接编译进二进制文件中。 |
| `.env` | 你的[环境配置](configuration.md#environment-configuration)，例如数据库连接 URL 和加密密钥。 |
| `package.json` | 前端依赖项以及 `npm run dev` 等 npm 脚本。 |
| `vite.config.ts` | Vite 配置：包括插件、前端入口文件，以及 `npm run check` 所应用的格式化与 Lint 规则。 |
| `database/migrations/` | [数据库迁移](migrations.md)文件，每次结构变更对应一个 Rust 文件。 |
| `database/seeders/` | [数据填充器（Seeders）](seeding.md)，用于向数据库填充数据行。 |
| `src/` | 应用的 [Rust 源码](#the-src-directory)。 |
| `resources/` | 应用的[前端源码](#the-resources-directory)，例如页面组件和样式表。 |
| `public/` | 应用直接对外提供静态服务的目录，例如 `favicon.ico` 以及 `public/build/` 中的构建产物。 |
| `storage/` | 应用运行期间[写入的文件](#the-storage-directory)，例如用户上传的文件和日志文件。 |
| `bootstrap/ssr/` | 运行 `npm run build:ssr` 生成的[服务端渲染（SSR）](inertia.md#server-side-rendering)打包产物。 |
| `tests/` | 应用的[测试代码](#the-tests-directory)。 |

你可以在 `Cargo.toml` 的 `[package]` 部分重命名项目，但请保持 `[lib]` 的名称为 `app`，因为 Laravel 和你的测试代码都会通过该名称来引用你的模块，例如 `use app::models::User`。

<a name="the-resources-directory"></a>
### `resources` 目录

`resources` 目录存放着前端源码，Vite 会将其构建输出到 `public/build/`：

| 路径 | 用途 |
| --- | --- |
| `resources/js/app.tsx` | 前端入口文件，负责初始化并启动 Inertia。 |
| `resources/js/pages/` | [Inertia](inertia.md) 页面组件。处理器按名称渲染它们，例如 `inertia::render("Welcome", ...)` 会渲染 `Welcome.tsx`。`Error.tsx` 则负责渲染应用的[错误页面](inertia.md#error-pages)。 |
| `resources/views/app.html` | [根视图](inertia.md#the-root-view)，即所有页面渲染时共用的外层 HTML 文档。其他[视图](views.md)也存放在 `resources/views` 中。 |
| `resources/css/app.css` | 样式文件，其中导入了 Tailwind。 |
| `resources/images/` | 页面中引用的图片资源，Vite 会将其与其他前端资源一并打包。 |

<a name="the-storage-directory"></a>
### `storage` 目录

`storage` 目录存放应用运行时写入的文件，其中的内容会被 Git 忽略。`storage/app/` 用于存放应用持久化保存的文件，例如上传文件或 SQLite 数据库。`public` [磁盘](filesystem.md)将文件保存在 `storage/app/public`，Laravel 会在 `/storage` 路径下[对外提供访问](filesystem.md#the-public-disk)，因此用户可以通过 `/storage/avatars/1.png` 下载保存在 `avatars/1.png` 的头像。`local` 磁盘则将私有文件保存在 `storage/app/private`。

在生产环境中，通常建议改用对象存储来存放上传文件，这样多台服务器都能访问同一份文件，且重新部署时不会丢失。[Laravel Cloud 对象存储](filesystem.md#laravel-cloud-object-storage)无需启用额外的 Cargo feature 即可开箱即用；你也可以通过启用 Laravel 的 `s3` feature 来使用任何 [S3 兼容磁盘](filesystem.md#s3-compatible-disks)。

当你使用 `daily` [日志通道](logging.md#channels)时，`storage/logs/` 用于存放日志文件。默认情况下日志输出到标准错误（stderr），因此除非你修改了日志配置，否则该目录会保持为空。

<a name="the-tests-directory"></a>
### `tests` 目录

`tests` 目录存放应用的[测试代码](testing.md)。Cargo 会将其中每个文件作为依赖你应用的独立 crate 进行编译，因此测试只能访问 `src/lib.rs` 中声明为 `pub` 的模块。新应用自带两个测试文件：`welcome.rs` 测试欢迎页面，`api.rs` 测试 `/api/version` 路由。运行 `cargo test` 即可执行测试。正如[刷新数据库](testing.md#refreshing-the-database)一节所述，它们需要连接 PostgreSQL 数据库。

<a name="the-src-directory"></a>
## `src` 目录

你的绝大多数 Rust 代码都位于 `src` 目录中，并按职责划分为不同的模块，例如 `routes` 存放路由文件，`models` 存放模型。

<a name="configuring-your-application"></a>
### 配置应用

`src/app.rs` 负责配置整个应用。其中的 `configure` 函数用于注册数据库迁移、扩展包的[服务提供者](packages.md#service-providers)、[用户认证](authentication.md)看守器（Guard）、路由文件以及[中间件](middleware.md)。每当需要注册新组件时，你都会回到这里。

`src/main.rs` 负责运行这套配置。不带参数运行时会启动 Web 服务；若传入命令名称（如 `laravel migrate`），则会执行对应的[控制台命令](console.md)。

`src/testing.rs` 同样基于 `configure` 函数构建，确保测试运行的正是你将要部署的应用。它调用 `for_testing` 读取 `.env.testing` 或 `.env`，应用测试环境覆盖项，并启用 `refresh_database` 为每个测试分配独立数据库。`#[laravel::test]` 会调用其中的 `create` 函数，因此测试专用的覆盖配置可添加在此处，详见[配置测试](testing.md#configuring-your-tests)。

`src/lib.rs` 用于声明应用包含的模块，具体方法见[添加自定义模块](#adding-your-own-modules)。

<a name="routes-handlers-and-middleware"></a>
### 路由、处理器与中间件

`src/routes` 目录存放路由文件。大多数路由应放在 `web.rs` 中，这里的路由会经过 Session 会话、加密 Cookie、[CSRF 防护](csrf.md)和 Inertia 处理。`api.rs` 中的路由是无状态的，Laravel 会自动为其 URI 加上 `/api` 前缀，因此 `api.rs` 中的 `/version` 路由实际响应 `/api/version`。`channels.rs` 用于决定谁可以订阅私有（Private）和存在（Presence）[广播频道](broadcasting.md)。更多细节请参阅[路由指南](routing.md#the-default-route-files)。

路由会指向[处理器（Handlers）](handlers.md)，即位于 `src/http/handlers` 中将请求转换为响应的异步函数。建议为每个资源单独建立模块，例如使用 `handlers::posts` 来组织文章的列表、详情和保存路由。`src/http/middleware` 存放你的[中间件](middleware.md)，其中包括用于向每个页面[共享数据](inertia.md#shared-data)的 `HandleInertiaRequests`，以及一个可供替换的 `#[middleware]` 示例函数。

<a name="models"></a>
### 模型

`src/models` 目录存放应用的[模型（Models）](models.md)。模型是一个用于读写对应数据库表的结构体。新应用自带一个对应 `users` 表的 `User` 模型，[用户认证](authentication.md)系统会使用它来完成用户登录。

<a name="config-files"></a>
### 配置文件

`src/config` 目录存放[配置文件](configuration.md#config-files)。由于大多数配置项直接来自 `.env` 文件，新应用最初只有三个配置文件：`database.rs` 用于数据库连接、`cors.rs` 用于[跨域请求](routing.md#cors)，以及 `services.rs` 用于[自定义配置段](configuration.md#your-own-config-sections)（如 Sentry DSN）。当你需要设置环境变量无法表达的内容（例如添加新的缓存存储）时，可以在此新建配置文件。

<a name="console-commands-and-the-schedule"></a>
### 控制台命令与任务调度

`src/console` 目录存放[控制台命令](console.md#writing-commands)。`src/console/mod.rs` 负责声明各个命令文件，并包含你的[任务调度](scheduling.md)配置。

新应用自带一个位于 `inspire.rs` 的示例命令 `inspire`（运行 `laravel inspire` 时会打印一句励志名言），以及一个每小时运行一次该命令的调度任务。它主要用于向你展示命令的基本结构，编写好自己的命令后即可将其删除，同时记得从 `src/console/mod.rs` 中移除对应的 `mod` 声明和调度条目。

<a name="events-and-listeners"></a>
### 事件与监听器

`src/events` 目录存放[事件（Events）](events.md)，即描述应用中发生了某件事的结构体（例如 `UserRegistered`）。`src/listeners` 目录存放响应这些事件的 `#[listener]` 函数，例如 `send_welcome_email` 监听器可以向每位新用户发送欢迎邮件。新应用自带一对示例 `ExampleEvent` 和 `handle_example`，供你参考它们的结构。

<a name="adding-your-own-modules"></a>
### 添加自定义模块

随着应用不断扩展，你会编写一些现有目录尚未涵盖的代码类型。请为每种类型建立对应的模块，常见模块如下：

| 模块 | 用途 |
| --- | --- |
| `src/jobs/` | [队列任务](queues.md#creating-jobs)。 |
| `src/mail/` | [可邮寄类（Mailables）](mail.md#writing-mailables)。 |
| `src/notifications.rs` | [消息通知](notifications.md#writing-notifications)。 |
| `src/policies/` | [授权策略](authorization.md#writing-policies)。 |
| `src/services/` | 通过 [`#[singleton]` 或 `#[bind]`](container.md#service-functions) 注册的[服务](container.md)。 |
| `src/features.rs` | [功能开关](feature-flags.md#defining-features)。 |

请在 `src/lib.rs` 中声明每个新模块，并在该模块的 `mod.rs` 中声明其子文件。例如，下面的 `jobs` 模块在 `src/jobs/send_welcome_email.rs` 中定义了 `SendWelcomeEmail` 任务：

```rust
// src/lib.rs
pub mod jobs;
```

```rust
// src/jobs/mod.rs
mod send_welcome_email;

pub use send_welcome_email::SendWelcomeEmail;
```

如果测试需要访问模块中的内容（例如测试需要验证某个队列任务是否被分发），请将该模块声明为 `pub`。新应用默认将 `console` 保持为私有模块，因为测试是按命令名称来调用它们的。

你也可以按业务领域将较大的功能聚合到独立模块中，而不必按代码类型分散在不同目录里。例如，`src/services/` 很适合放置独立的 API 客户端，而 `src/billing/` 模块则可以把支付客户端、配置段、中间件和队列任务全部集中管理在一处。

Laravel 会通过属性宏自动发现任意已声明模块中的命令、调度任务、监听器、队列任务、服务、功能开关和配置段，因此你无需在 `src/app.rs` 中逐一注册。不过，Rust 编译器只会编译你显式声明了的模块。如果你忘记写 `mod` 语句，Rust 会静默跳过该文件且不会发出任何警告，里面的代码也就不会生效。
