# 开发环境

- [简介](#introduction)
- [在本地运行应用](#running-your-application-locally)
    - [验证命令](#verification-commands)
- [管理 Cargo 构建产物与磁盘空间](#managing-cargo-build-artifacts-and-disk-space)
    - [共享构建缓存](#the-shared-build-cache)
    - [更快、更小的开发构建](#faster-smaller-development-builds)
    - [清理构建产物](#cleaning-up-build-artifacts)
    - [保持 Cargo 缓存精简](#keeping-cargo-caches-lean)
- [使用 AI Agent 进行开发](#developing-with-ai-agents)
    - [项目指令与技能（Skills）](#project-instructions-and-skills)
    - [与版本匹配的框架文档](#version-matched-framework-documentation)
    - [使用云端 Agent 进行开发](#developing-with-cloud-agents)

<a name="introduction"></a>
## 简介

Laravel for Rust 应用的日常开发主要围绕几款工具展开：用于同时启动服务端、队列处理器和 Vite 的 `laravel dev`，用于构建和测试后端的 Cargo，以及能够协助你实现并验证功能的 AI 编程 Agent。由于 Cargo 会从源码编译所有依赖，合理利用内置的默认配置与开发习惯，将显著提升你的迭代速度并大幅节省磁盘空间。

本指南将介绍本地开发工作流、新 Laravel 应用如何有效控制 Cargo 构建产物占用，以及如何充分利用内置的 Agent 指令、技能与云端 Agent 工作流。

<a name="running-your-application-locally"></a>
## 在本地运行应用

在本地开发应用时，通常需要同时运行 Web 服务器、队列处理器和 Vite 资源服务器。使用 `laravel dev` 即可一键启动这三者：

```shell
laravel dev
```

在 `laravel dev` 运行期间，只要保存 `src/`、`Cargo.toml`、`Cargo.lock` 或 `.env` 中的文件，服务端和队列处理器就会自动重新编译并重启；服务端就绪后，浏览器也会自动刷新。`resources/` 下的前端修改会通过 Vite 热更新，而 `resources/views/` 中的模板修改则会触发页面自动刷新。

如果你想单独运行某一个进程（例如在手动重启服务端时保持 Vite 持续运行），可以使用 `package.json` 中的独立脚本：

```shell
npm run dev:server
npm run dev:queue
npm run dev:vite
```

你可以在项目内的任意目录下通过 `laravel` CLI 运行应用的[控制台命令](console.md)，例如 `laravel migrate` 或 `laravel route:list`。在未安装 `laravel` CLI 的环境中，也可以改用 Cargo 来运行命令：

```shell
cargo run -- route:list
```

<a name="websockets"></a>
#### WebSockets

如果你的应用需要通过 WebSocket 广播事件，请在启用 Laravel 的 `reverb` feature 后，在另一个终端窗口中与 `laravel dev` 并行运行本地 Reverb 服务器：

```shell
laravel reverb:start
```

有关本地服务器配置的更多信息，请参阅 [WebSockets 指南](websockets.md)。

<a name="verification-commands"></a>
### 验证命令

在发起 Pull Request 或交付代码改动之前，请运行测试套件、代码检查工具（Linter）和前端校验，以便尽早发现问题：

```shell
cargo test
cargo fmt
cargo clippy --all-targets
npm run types:check
npm run check
```

如果只想在迭代过程中聚焦运行某一个测试或模块，可以向 Cargo 传入名称过滤参数，例如 `cargo test posts`。如需自动修复前端的 Lint 和格式问题，请运行 `npm run check:fix`。有关编写功能测试和配置测试数据库的更多内容，请参阅[测试指南](testing.md)。

<a name="managing-cargo-build-artifacts-and-disk-space"></a>
## 管理 Cargo 构建产物与磁盘空间

Cargo 会从源码编译依赖图中的每一个 crate，包括框架本身、数据库驱动以及异步运行时。如果你同时开发多个 Laravel 应用、频繁切换 Git worktree，或者在 Debug 和 Release 构建之间来回切换，编译产物可能会在磁盘上膨胀到几十 GB。新的 Laravel 应用自带两项默认配置，能够立竿见影地减少空间占用；配合一些良好的 Cargo 使用习惯，还能让磁盘占用长期保持在可控范围内。

<a name="the-shared-build-cache"></a>
### 共享构建缓存

默认情况下，Cargo 会在每个项目各自的 `target/` 目录中单独编译一份所有依赖的副本。如果你在同一台机器上构建三个 Laravel 应用，Cargo 通常会将整棵依赖树重复编译并存储三次。

为了避免这种重复，每个新建的 Laravel 应用都包含了一个 `.cargo/config.toml` 文件，将 Cargo 的中间构建目录指向同一个共享位置：

```toml
[build]
build-dir = "{cargo-cache-home}/build/laravel-rust"
```

启用该配置后，Cargo 会将已编译的依赖和中间产物统一存放在 Cargo 缓存主目录下的一个共享目录中（macOS 和 Linux 上默认为 `~/.cargo/build/laravel-rust`）。每个应用自身的 `target/` 目录只保留项目最终的可执行二进制文件，从而保持极小的体积。

当你创建第二个 Laravel 应用，或为新功能分支检出一个新的 Git worktree 时，Cargo 会直接复用已经编译好的依赖。全新的构建只需几秒钟即可完成自身应用代码的编译，而无需重新构建整棵依赖树并向磁盘额外写入 1 GB 以上的数据。

如果你更希望将某个应用的构建产物隔离在它自己的 `target/` 目录中，只需从 `.cargo/config.toml` 中删除 `build-dir` 这一行即可。

<a name="faster-smaller-development-builds"></a>
### 更快、更小的开发构建

为每一个第三方 crate 生成完整的调试符号（debug symbols）会大幅拖慢开发构建的链接速度，并显著增加磁盘占用。每个新应用都在 `Cargo.toml` 中精简了调试信息，同时仍为你的应用代码保留了可读的堆栈跟踪（stack trace）：

```toml
[profile.dev]
debug = "line-tables-only"

[profile.dev.package."*"]
debug = false
```

`debug = "line-tables-only"` 会在 panic 和回溯（backtrace）中为你自己的代码保留文件名与行号，而不会写入完整的变量调试表；为 `[profile.dev.package."*"]` 设置 `debug = false` 则会完全省略第三方 crate 的调试符号。

如果你需要挂载 `lldb` 或 `gdb` 等原生调试器来检查应用中的局部变量，可以在调试期间临时将 `debug = "line-tables-only"` 改为 `debug = true`，调试结束后再改回原值。

<a name="cleaning-up-build-artifacts"></a>
### 清理构建产物

随着时间推移，更新 Rust 工具链、升级依赖或切换 feature flag 都会在构建缓存中留下旧的编译产物。在删除任何内容之前，可以先预览 `cargo clean` 将会移除哪些文件以及能释放多少空间：

```shell
cargo clean --dry-run
```

如果只想清理当前应用的编译产物，同时保留共享缓存中已编译的依赖，请传入 `--workspace` 参数：

```shell
cargo clean --workspace
```

如果你在本地运行过 `cargo build --release` 生成了生产构建，并希望在不影响开发构建的情况下释放这部分空间，可以单独清理 release 配置产物：

```shell
cargo clean --release
```

如果你想同时清空当前项目的 `target/` 目录以及位于 `~/.cargo/build/laravel-rust` 的整个共享构建缓存，请不带任何参数直接运行 `cargo clean`：

```shell
cargo clean
```

> [!WARNING]
> 由于 `.cargo/config.toml` 将 `build-dir` 指向了 `~/.cargo/build/laravel-rust`，不带参数运行 `cargo clean` 会删除机器上所有 Laravel 应用共用的构建缓存。下次构建任意应用时，都必须从头重新编译所有依赖。如果只想清理当前项目，请使用 `cargo clean --workspace`。

<a name="keeping-cargo-caches-lean"></a>
### 保持 Cargo 缓存精简

以下几个习惯可以帮助你防止 Cargo 在长期开发中占满硬盘：

- **升级 Rust 后清理共享缓存。** 每次执行 `rustup update` 都会在旧工具链产物旁生成一套新的编译产物。更新 Rust 后运行一次 `cargo clean`，即可立即清除过期文件。
- **移除不再使用的旧 Rust 工具链。** 如果你在稳定版之外安装了 nightly 或指定版本的工具链，可以通过 `rustup toolchain list` 查看已安装列表，并使用 `rustup toolchain remove <name>` 删除不再需要的工具链。
- **仅启用实际用到的 Cargo features。** `Cargo.toml` 中的可选驱动（如 `database-mysql`、`redis`、`s3` 或 `sqs`）都会各自引入额外的 crate。移除应用用不到的 feature 可以同时缩短编译时间并减小缓存体积。
- **除非确有必要，否则避免在本地执行 Release 构建。** Release 构建会单独编译一份经过完整优化的依赖图副本。本地开发只需依赖开发构建即可，把 Release 构建交给 CI 流水线或 [Laravel Cloud](deployment.md#deploying-to-laravel-cloud) 在部署时完成。
- **留意 Cargo 的缓存目录。** 除了 `~/.cargo/build/laravel-rust` 之外，Cargo 还会在 `~/.cargo/registry` 中存放下载的 crate 压缩包与解压后的源码。磁盘空间紧张时，可以检查这两个目录以确认空间占用的来源。

<a name="developing-with-ai-agents"></a>
## 使用 AI Agent 进行开发

Laravel 可预测的目录结构、强静态类型系统以及内置的测试辅助工具，为 AI 编程 Agent 提供了编写地道代码所需的完整上下文。每个新建的 Laravel 应用都自带项目指令文件和专项 Agent 技能（Skills），用来告知 Agent 文件应放在何处、应用如何测试，以及去哪里查阅与当前已安装框架版本精确匹配的文档。

<a name="project-instructions-and-skills"></a>
### 项目指令与技能（Skills）

在每个新应用的根目录下，你都会看到两个指令文件和一个 `.agents/skills/` 目录：

- `AGENTS.md` 为编程 Agent 提供了应用目录布局、验证命令和开发规范的简明概览，包括面向资源的处理器写法、测试实践以及新代码的存放位置。
- `CLAUDE.md` 导入了 `@AGENTS.md`，因此无论工具读取哪个文件，获取到的都是同一份指令。
- `.agents/skills/` 包含七个 [Agent Skills](https://agentskills.io)，Agent 在处理应用特定领域的工作时会按需加载它们：
    - `writing-laravel-rust-apps` 帮助 Agent 定位已安装的框架文档、按领域组织代码、编写精简的 CRUD 处理器和子资源、在 `src/actions/` 下提取可复用的 action 函数，并遵循 Laravel for Rust 的惯用写法。
    - `database-and-models` 涵盖 `#[model]` 结构体、强类型列查询、预加载关联、只增不改的前向迁移（forward-only migrations）、框架表结构宏，以及将每个模型的策略（Policy）和工厂（Factory）放在同一个文件中。
    - `validation-and-input` 涵盖强类型请求体验证（`Valid<T>` 与 `#[laravel::input]`）、宽松查询参数结构体（`Query<T>` 与 `#[laravel::query]`）、必需的授权属性以及自定义验证规则。
    - `auth-and-authorization` 涵盖 `Authenticatable` 用户、`#[laravel::auth::page(...)]` 路由、`Authenticated<User>`、`#[policy]` 结构体以及编译期检查的 `user.authorize(...)` 权限校验。
    - `queues-and-workflows` 涵盖如何在任务（Task）、队列任务（Job）、持久化工作流（Workflow）和事件/监听器之间做选择、声明模块以确保属性宏被正确发现、确定性工作流步骤以及轻量的调度回调。
    - `testing-laravel-rust-apps` 指导 Agent 在 `tests/` 下编写 HTTP 功能测试、使用 `refresh_database` 和模型工厂、模拟（Fake）子系统，以及直接测试队列任务、监听器和调度逻辑。
    - `inertia-frontend` 指导 Agent 构建基于 Inertia v3、React、TypeScript 和 Tailwind CSS v4 的页面、表单、共享数据（Shared Props）以及 Vite Plus 资源。

随着应用的不断演进，记得同步更新 `AGENTS.md` 和 `.agents/skills/`。将你的领域术语、自定义服务以及团队内部规范补充进去，让每次 Agent 会话都能遵循团队既定的开发模式。

<a name="version-matched-framework-documentation"></a>
### 与版本匹配的框架文档

由于 Laravel for Rust 迭代迅速，依赖记忆中的训练数据或网页搜索的 AI Agent 很容易猜出过时的函数签名，或混淆其他框架的 API。为此，`laravel-rust` crate 直接打包了与你应用当前所依赖版本完全对应的完整 Markdown 指南。

`writing-laravel-rust-apps` 技能中包含一个辅助脚本，可以打印出当前 `Cargo.lock` 对应的已安装文档目录路径：

```shell
.agents/skills/writing-laravel-rust-apps/scripts/docs-path.sh
```

Agent 在编写代码前会先运行此脚本读取 `<docs>/documentation.md`，并打开对应功能的指南。你也可以随时自己运行该脚本，搜索或浏览与当前应用版本完全一致的离线文档。

<a name="developing-with-cloud-agents"></a>
### 使用云端 Agent 进行开发

你完全可以在本地笔记本上开发 Laravel for Rust 应用，共享构建缓存也让本地迭代流畅了许多。尽管如此，使用 Laravel for Rust 的最佳日常开发体验来自于借助云端编程 Agent（例如 [Amp](https://ampcode.com)、[Cursor](https://cursor.com) 和 [Devin](https://devin.ai)），并让多个 Agent 并行工作。

Rust 编译器能在代码运行前捕获大量潜在 Bug，但在本地编译庞大的依赖图并运行完整的测试套件依然会消耗不少磁盘空间、CPU 和时间。把这些工作交给并行运行的云端 Agent，既能保留编译器带来的安全保障，又无需为磁盘空间和本地构建等待而烦恼：

- **不占用本地磁盘空间与硬件资源。** 云端沙盒会在远程机器上处理编译、构建缓存和测试数据库，你不必再时刻清理数 GB 的 Cargo 产物，也不用听着笔记本风扇狂转等待编译。
- **并行推进，告别排队等待构建。** 与其在一个分支上串行等待一轮又一轮的编译和测试，不如同时向多个云端 Agent 分配三四个相互独立的任务（例如新增一个资源接口、编写一个后台队列任务、更新一个 Inertia 页面），然后坐等 Pull Request 提交上来逐一审查。
- **审查前即可完成快速验证。** Rust 的类型检查器、`cargo clippy`、TypeScript 的类型检查器以及 Laravel 隔离的数据库功能测试，能够为远程 Agent 提供快速、客观的反馈。结合 `AGENTS.md`、`.agents/skills/` 以及内置的版本匹配文档，云端 Agent 可以独立完成功能实现、运行 `cargo test` 和 `npm run check`、自行修复编译或测试报错，并提交一个随时可供审查的 Pull Request。
- **每个 Pull Request 都可实时预览。** 当你将应用托管在 [Laravel Cloud](deployment.md#deploying-to-laravel-cloud) 上时，预览环境会自动为每个 Pull Request 构建并部署。甚至不需要在本地检出分支，你就能直接在真实浏览器中通过实时预览 URL 测试 Agent 的成果。

为了充分发挥并行云端 Agent 的威力，请利用 [`refresh_database`](testing.md#refreshing-the-database) 和子系统 Fake 保持测试快速且自包含，随着架构演进及时更新 `AGENTS.md`，并将功能拆分为清晰、独立、可由 Agent 端到端验证的小任务。
