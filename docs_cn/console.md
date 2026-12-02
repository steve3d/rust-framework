# 控制台

- [简介](#introduction)
- [编写命令](#writing-commands)
    - [参数与选项](#arguments-and-options)
    - [退出状态](#exit-status)
    - [命令结构体](#command-structs)
- [注册命令](#registering-commands)
- [编写输出](#writing-output)
    - [带样式的文本](#styled-text)
    - [静默与详细输出](#quiet-and-verbose-output)
- [提示输入](#prompting-for-input)
    - [验证回答](#validating-answers)
    - [菜单](#menus)
    - [自动补全与多行回答](#autocomplete-and-multiline-answers)
    - [无人值守运行](#running-unattended)
- [显示进度](#showing-progress)
    - [处理集合](#processing-collections)
    - [使用旋转指示器运行工作](#running-work-with-a-spinner)
- [处理信号](#handling-signals)
    - [长时运行命令](#long-running-commands)
- [后台工作](#background-work)
- [测试命令](#testing-commands)

<a name="introduction"></a>
## 简介

并非应用中的所有任务都始于 HTTP 请求。你可能需要每晚导入 CSV 文件、清理过期草稿，或在生产环境中修复数据。控制台命令直接从应用的二进制文件处理这些任务，并可完全访问你的配置、服务和模型。

不带命令运行应用二进制文件会启动 HTTP 服务器；传入命令名称则会执行该命令。在开发期间，请通过 [Laravel CLI](installation.md#installing-the-laravel-cli) 运行命令，它会编译应用并随后执行你指定的命令，仅在构建失败时才显示编译器输出：

```shell
laravel serve                # serve the application
laravel route:list           # run a command
laravel list                 # list every command
laravel help route:list      # show a command's help
```

在生产环境中，你可以使用相同参数运行构建好的二进制文件，例如 `./app migrate --force`。

每个命令都会启动应用并在[应用上下文](context.md)内执行，因此 `config`、`resolve`、URL 辅助函数以及[日志通道](logging.md)都能像在 HTTP 处理函数中一样正常工作。由于没有传入的 HTTP 请求，Session 会话和请求辅助函数不可用。

<a name="writing-commands"></a>
## 编写命令

除了内置命令之外，你还可以编写自己的命令。新建应用将每个命令放在 `src/console/` 下的独立文件中。使用 `#[command]` 及其名称注解一个异步函数即可定义命令。其参数定义了命令的输入，由 [clap](https://docs.rs/clap/latest/clap/_derive/) 解析为类型化的值。例如，下面这个命令用于发布草稿文章：

```rust
use laravel::console::{Console, command};
use laravel::model::update;

use crate::models::Post;

/// Publish a draft post.
#[command("posts:publish")]
pub async fn publish_post(
    /// The ID of the post to publish.
    id: i64,
    /// Publish the post again if it's already published.
    #[arg(long)]
    force: bool,
    console: &mut Console,
) -> laravel::Result<()> {
    let mut post = Post::find_or_fail(id).await?;

    if post.published_at.is_some() && !force {
        console.info(format!("Post `{id}` is already published."));

        return Ok(());
    }

    update!(post { published_at: laravel::now() }).await?;

    console.success(format!("Post `{id}` published."));

    Ok(())
}
```

函数的文档注释会成为 `list` 和 `--help` 中显示的说明，每个参数的文档注释则用于说明该参数。Laravel 会自动[发现命令函数](#registering-commands)，因此你可以立即运行该命令：

```shell
laravel posts:publish 42 --force
laravel posts:publish --help
```

除了 CLI 参数外，命令还可以按任意顺序接收用于输出和提示的 `&mut Console`、通过 `Inject<T>` 注入的[服务](container.md)、通过 `Section<T>` 注入的[配置节](configuration.md#your-own-config-sections)以及 `&Application`。这些注入参数不会参与命令行解析。例如，内置的 `inspire` 命令接收 `Inject<Inspiring>` 来获取名言。

<a name="arguments-and-options"></a>
### 参数与选项

上面的普通参数 `id` 定义了一个位置参数。`#[arg(..)]` 支持 clap 的任意[参数属性](https://docs.rs/clap/latest/clap/_derive/#arg-attributes)，包括用于命名选项的 `long`、用于单字母标志的 `short` 以及用于默认值的 `default_value_t`。下面这个版本的 `posts:publish` 接收多个 ID 和一个 `--min-votes` 选项：

```rust
use laravel::console::{Console, command};

/// Publish draft posts.
#[command("posts:publish")]
pub async fn publish_posts(
    /// The IDs of the posts to publish.
    #[arg(required = true)]
    ids: Vec<i64>,
    /// Publish posts that are already published again.
    #[arg(short, long)]
    force: bool,
    /// Publish only the posts with at least this many votes.
    #[arg(long, value_name = "VOTES", default_value_t = 0)]
    min_votes: i64,
    console: &mut Console,
) -> laravel::Result<()> {
    // ...

    Ok(())
}
```

Clap 会将蛇形命名参数转换为短横线命名的标志：

```shell
laravel posts:publish 3 7 12 -f --min-votes=10
```

每个参数的 Rust 类型决定了 clap 如何解析它：

| 类型 | 命令行行为 |
| --- | --- |
| `i64`、`String`、`PathBuf` 及其他可解析类型 | 必填值。 |
| `Option<T>` | 可选值。 |
| 带有 `#[arg(long)]` 的 `bool` | 布尔开关，例如 `--force`。 |
| `Vec<T>` | 可重复值，例如 `--tag rust --tag laravel`。 |
| 带有 `#[arg(value_enum)]` 并派生 `clap::ValueEnum` 的枚举 | 枚举变体之一，会在 `--help` 中列出。 |
| 带有 `#[command(flatten)]` 并派生 `clap::Args` 的结构体 | 跨命令复用的共享选项组。 |

命令级别的属性（如别名）紧跟在命令名称之后。支持 clap 的任意[命令属性](https://docs.rs/clap/latest/clap/_derive/#command-attributes)：

```rust
#[command("posts:publish", visible_alias = "publish")]
```

要派生 clap 特征（trait），请从 `laravel::console` 导入 `clap`，而不要在 `Cargo.toml` 中单独添加 `clap` 依赖。

<a name="exit-status"></a>
### 退出状态

返回 `()` 或 `Ok(())` 的命令会以状态码 `0` 退出。要返回特定的退出码，请返回 `u8` 或 `laravel::Result<u8>`。例如，如果文章已经发布，下面这个命令会以状态码 `1` 退出：

```rust
use laravel::console::{Console, command};
use laravel::model::update;

use crate::models::Post;

/// Publish a draft post.
#[command("posts:publish")]
pub async fn publish_post(id: i64, console: &mut Console) -> laravel::Result<u8> {
    let mut post = Post::find_or_fail(id).await?;

    if post.published_at.is_some() {
        console.error(format!("Post `{id}` is already published."));

        return Ok(1);
    }

    update!(post { published_at: laravel::now() }).await?;

    Ok(0)
}
```

如果命令返回 `Err` 或发生 panic，Laravel 会将错误打印到 stderr，通过你的[错误处理器](errors.md#reporting-errors)报告它，并以状态码 `1` 退出。在上面的示例中，当文章不存在时 `find_or_fail` 会返回错误，因此用 `?` 传播它即可干净地处理缺失记录。

<a name="command-structs"></a>
### 命令结构体

如果你更喜欢在结构体中组织命令输入，请在结构体上派生 `clap::Parser`，并在包含其 `handle` 方法的 `impl` 块上放置 `#[laravel::console::command]`。结构体的字段定义了 CLI 参数，而 `handle` 接收与命令函数相同的注入参数：

```rust
use laravel::console::{Console, clap};
use laravel::model::update;

use crate::models::Post;

/// Publish a draft post.
#[derive(clap::Parser)]
#[command(name = "posts:publish")]
pub struct PublishPost {
    /// The ID of the post to publish.
    id: i64,
}

#[laravel::console::command]
impl PublishPost {
    async fn handle(self, console: &mut Console) -> laravel::Result<()> {
        let mut post = Post::find_or_fail(self.id).await?;

        update!(post { published_at: laravel::now() }).await?;

        console.success(format!("Post `{}` published.", self.id));

        Ok(())
    }
}
```

与命令函数不同，命令结构体必须[显式注册](#registering-commands)。

<a name="registering-commands"></a>
## 注册命令

Laravel 会自动发现并注册应用 `app` crate 中的每个 `#[command]` 函数，无论它位于哪个模块，只要该模块通过 `mod` 声明即可。

在 `src/app.rs` 中使用 `commands.add` 注册[命令结构体](#command-structs)：

```rust
Application::configure()
    .with_commands(|commands, _config| {
        commands.add::<PublishPost>();
    })
```

注册同名命令会替换先前的定义，使你的应用可以覆盖扩展包或框架命令。扩展包通过其[服务提供者](packages.md#commands)注册命令。

要按周期性计划运行控制台命令，请在[任务调度器](scheduling.md)中配置它们。

<a name="writing-output"></a>
## 编写输出

命令会将状态消息和主要输出写入不同的流，以保持管道输出的整洁。状态消息会带有彩色标记输出到 stderr：

```rust
console.info("Importing users...");
console.warn("Skipping a duplicate.");
console.error("Could not read users.csv.");
console.step("Installing dependencies...");
console.success("Imported.");
```

主要输出写入 stdout。使用 `line` 打印普通文本行，使用 `new_line` 打印空行：

```rust
console.line("Import complete.");
console.new_line();
console.line("Next steps...");
```

`table` 也写入 stdout，并会自动换行单元格以适应终端宽度。传入表头数组和长度匹配的行数据：

```rust
let users = User::all().await?;

console.table(
    ["Name", "Email"],
    users.iter().map(|user| [&user.name, &user.email]),
);
```

要在 stderr 上显示带标题的消息块（例如安装后说明），请使用 `note`：

```rust
console.note("Next steps", "Review your configuration, then run the import.");
```

<a name="styled-text"></a>
### 带样式的文本

要为行中的部分文本设置样式，请使用 `markup`。标签接受以分号分隔的 `fg`、`bg` 和 `options`，并使用 `</>` 关闭标签：

```rust
use laravel::console::escape_markup;

console.markup(
    "<fg=black;bg=cyan> Notice </> <fg=emerald-400;options=bold>Ready</>",
);

let name = console.ask("What is your name?").await?;

console.markup(format!(
    "<fg=sky-400>Hello, {}.</>",
    escape_markup(&name),
));
```

颜色支持 ANSI 名称（如 `red`）、[Tailwind CSS 颜色](https://tailwindcss.com/docs/colors)（如 `emerald-400`）或十六进制颜色码（如 `#ff8800`）。请始终使用 `escape_markup` 包裹不受信任或用户提供的文本，以免 `<` 字符被解析为标签。

<a name="quiet-and-verbose-output"></a>
### 静默与详细输出

每个命令都支持全局的 `--quiet`（`-q`）和 `--verbose`（`-v`）标志。最多重复三次 `-v` 以增加输出详细程度：

```shell
laravel users:import -v
laravel users:import -vvv
laravel users:import --quiet
```

使用 `verbose`、`very_verbose` 和 `debug` 编写受详细程度控制的消息。每行仅在用户传入该级别或更高级别的详细标志时才会打印：

```rust
console.info("Importing users...");
console.verbose("Reading users.csv");
console.very_verbose("Checking each user record");
console.debug("Using the CSV importer");
```

| 标志 | 显示的输出 |
| --- | --- |
| `-q`, `--quiet` | 仅显示 `console.error` 和命令失败信息。 |
| 无 | 标准消息、输出和进度显示。 |
| `-v` | 增加 `verbose` 行。 |
| `-vv` | 增加 `very_verbose` 行。 |
| `-vvv` | 增加 `debug` 行。 |

当计算诊断输出开销较大时，请在执行工作前先检查详细级别：

```rust
if console.is_verbose() {
    let count = User::query().count().await?;

    console.verbose(format!("{count} users before the import"));
}
```

使用 `is_very_verbose`、`is_debug` 和 `is_quiet` 检查其他级别。

<a name="prompting-for-input"></a>
## 提示输入

当命令需要运行者提供交互式输入时（例如新用户的姓名和邮箱），请使用 `ask` 获取文本、使用 `password` 获取隐藏输入，以及使用 `confirm` 询问是/否问题：

```rust
use laravel::console::{Console, command};
use laravel::model::create;

use crate::models::User;

/// Create a user.
#[command("user:create")]
pub async fn create_user(console: &mut Console) -> laravel::Result<()> {
    let name = console.ask("What is the user's name?").required(true).await?;
    let email = console.ask("What is their email address?").required(true).await?;
    let password = console.password("Choose a password").required(true).await?;

    if !console.confirm("Create the user?").default(true).await? {
        return Ok(());
    }

    create!(User {
        name: &name,
        email: &email,
        password: &password,
    })
    .await?;

    console.success("User created.");

    Ok(())
}
```

`ask` 和 `password` 返回 `String`，而 `confirm` 返回 `bool`。你可以提供 `default`，用户按回车键即可接受默认值：

```rust
let queue = console.ask("Which queue?").default("default").await?;
```

如果用户在提示期间按 Ctrl+C，Laravel 会返回 `PromptError::Cancelled`。使用 `?` 传播它会使命令以状态码 `130` 退出，而不会报告错误。

<a name="validating-answers"></a>
### 验证回答

传入 `.required(true)` 会拒绝空回答。对于自定义验证规则，请附加一个 `validate` 闭包，当输入无效时返回错误消息：

```rust
let email = console
    .ask("What is their email address?")
    .placeholder("you@example.com")
    .required(true)
    .validate(|email: &String| {
        if email.contains('@') {
            Ok(())
        } else {
            Err("Enter an email address.")
        }
    })
    .await?;

let password = console
    .password("Choose a password")
    .required(true)
    .validate(|password: &String| {
        if password.len() >= 8 {
            Ok(())
        } else {
            Err("Use at least eight characters.")
        }
    })
    .await?;
```

在交互式终端中，验证错误会重新提示用户，直到他们提供有效回答。由于 `validate` 是同步的，请在显示提示前加载其所需的任何数据（例如已有邮箱）。`placeholder` 会在空输入框中渲染暗色提示文本，而不会设置默认值。

<a name="menus"></a>
### 菜单

使用 `choice` 展示可通过方向键导航的单选菜单，使用 `multiselect` 允许通过空格键切换多个选项。当传入字符串选项时，`choice` 返回 `String`，`multiselect` 返回 `Vec<String>`：

```rust
let queue = console
    .choice("Which queue?", ["default", "high"])
    .default("default")
    .await?;

let roles = console
    .multiselect("Which roles?", ["admin", "editor", "viewer"])
    .default(["editor"])
    .await?;
```

默认值匹配选项的值而非其索引。在任一菜单上链式调用 `.searchable()` 可让用户通过输入过滤选项；在 `multiselect` 上调用 `.required(true)` 可要求至少选择一项。

当你希望选项的显示标签与其返回值不同时，请传入 `Choice` 条目。每个 `Choice` 还可以包含提示（hint），并保留你自己的 Rust 类型（例如枚举）：

```rust
use laravel::console::Choice;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Environment {
    Production,
    Staging,
}

let environment = console
    .choice(
        "Which environment?",
        [
            Choice::new(Environment::Production, "Production")
                .hint("Live customer traffic"),
            Choice::new(Environment::Staging, "Staging")
                .hint("Testing environment"),
        ],
    )
    .default(Environment::Staging)
    .await?;
```

默认值、验证回调以及测试中的脚本化回答均作用于底层的选项值，而非显示标签。

<a name="autocomplete-and-multiline-answers"></a>
### 自动补全与多行回答

`ask` 可以在用户输入时建议补全项，支持静态列表或接收当前输入的闭包：

```rust
let language = console
    .ask("Which language?")
    .autocomplete(["Rust", "Go", "TypeScript"])
    .await?;

let emails = User::query().pluck(User::email).await?;

let email = console
    .ask("Which user?")
    .autocomplete(move |input: &str| {
        emails
            .iter()
            .filter(|email| email.starts_with(input))
            .cloned()
            .collect()
    })
    .await?;
```

自动补全建议不会限制用户输入的内容，因此如果输入必须匹配已知选项，请加上 `.validate(..)`。由于自动补全闭包在每次按键时都会运行，请保持其执行快速。

对于较长的回复，请链式调用 `.multiline()`。按 Enter 插入换行；按 **Escape** 预览文本，按 **Enter** 提交：

```rust
let description = console.ask("Describe your project").multiline().await?;
```

<a name="running-unattended"></a>
### 无人值守运行

当部署脚本或 cron 任务运行你的命令时，无人值守在终端前回答交互式提示。传入 `--no-interaction`（`-n`）可使用默认值自动回答每个提示。当标准输入未连接到终端时，Laravel 也会自动进入非交互模式。在非交互模式下，每个提示（包括确认框）都必须定义 `.default(..)`，否则命令会以 `PromptError::NonInteractive` 失败。

由于 `--quiet` 本身不会禁用提示，在完全无人值守运行时请同时传入这两个标志：

```shell
laravel user:create --quiet --no-interaction
```

<a name="showing-progress"></a>
## 显示进度

当命令处理数千条记录时，显示进度条可以展示工作进展。当你知道条目总数时使用进度条，总数未知时使用旋转指示器（spinner）。例如，下面这个命令在推进进度条的同时删除未发布的草稿：

```rust
use laravel::console::{Console, command};

use crate::models::Post;

/// Delete every unpublished draft.
#[command("posts:prune")]
pub async fn prune_drafts(console: &mut Console) -> laravel::Result<()> {
    let drafts = Post::query()
        .filter(Post::published_at.is_null())
        .get()
        .await?;

    let mut progress = console.progress(drafts.len() as u64, "Deleting drafts...")?;

    for draft in drafts {
        draft.delete().await?;
        progress.advance(1);
    }

    progress.finish("Drafts deleted.")?;

    Ok(())
}
```

旋转指示器遵循相同的生命周期，只是不需要总数：

```rust
let spinner = console.spinner("Loading users...")?;

let users = User::all().await?;

spinner.finish("Users loaded.")?;
```

调用 `message` 更新显示的标签，调用 `hint` 在其下方渲染暗色文本。使用 `finish`、`cancel` 或 `fail` 结束任何进度条或旋转指示器。这些方法仅更新视觉显示；请从命令返回退出码或错误来控制退出状态。

由于进度显示在完成前会持有 `Console` 的可变借用，请在启动进度显示之前完成所有交互式提示。

<a name="processing-collections"></a>
### 处理集合

`progress_each` 会遍历集合，为每一项运行异步闭包并自动推进进度条，最后按顺序返回收集到的输出。下面是用 `progress_each` 编写的 `posts:prune`：

```rust
let drafts = Post::query()
    .filter(Post::published_at.is_null())
    .get()
    .await?;

console
    .progress_each("Deleting drafts", drafts, async |draft, mut progress| {
        progress.message(format!("Deleting {}", draft.title));

        draft.delete().await
    })
    .await?;
```

集合必须具有已知长度（例如 `Vec`、数组或范围）。如果任意一次迭代返回错误，`progress_each` 会立即停止并返回该错误。

<a name="running-work-with-a-spinner"></a>
### 使用旋转指示器运行工作

使用 `spin` 在异步闭包执行期间显示旋转指示器，并返回其输出：

```rust
let users = console
    .spin("Loading users...", async || User::all().await)
    .await?;
```

如果闭包返回错误，旋转指示器会将自身标记为失败，且 `spin` 会向上传播该错误。

要在共享标题下同时渲染多个进度条和旋转指示器，请使用 `progress_group`。

<a name="handling-signals"></a>
## 处理信号

当有人按 Ctrl+C 或进程管理器发送 `SIGTERM` 时，操作系统会向你的命令发送信号。默认情况下，命令会立即终止。若要在退出前完成当前工作单元，请调用 `console.trap_shutdown` 并在安全检查点检查 `is_requested`。例如，下面这个命令分页删除草稿，并在完成当前页后停止：

```rust
use laravel::console::{Console, command};
use laravel::stream::TryStreamExt;

use crate::models::Post;

/// Delete every unpublished draft.
#[command("posts:prune")]
pub async fn prune_drafts(console: &mut Console) -> laravel::Result<u8> {
    let shutdown = console.trap_shutdown()?;

    let mut pages = Post::query()
        .filter(Post::published_at.is_null())
        .chunk_by_id(100);

    while let Some(drafts) = pages.try_next().await? {
        for draft in drafts {
            draft.delete().await?;
        }

        if shutdown.is_requested() {
            console.info("Stopped. Run the command again to delete the rest.");

            return Ok(130);
        }
    }

    Ok(0)
}
```

`trap_shutdown` 在所有平台上捕获 Ctrl+C（`Signal::Interrupt`），在 Unix 上还捕获 `SIGTERM`（`Signal::Terminate`）。捕获信号不会退出命令或改变其退出状态。被中断时返回 `Ok(130)` 遵循 Ctrl+C 的标准 Shell 约定，使调用脚本知道工作尚未完成。

`trap_shutdown` 返回的 `Shutdown` 句柄实现了 `Clone` 并提供 `wait`，因此你可以结合 `task::select!` 让异步操作与关闭信号竞速：

```rust
use laravel::task;

task::select! {
    result = sync_feeds() => result?,
    _ = shutdown.wait() => {
        console.info("Shutting down...");
    }
}
```

要处理其他信号（例如在 Unix 上使用 `Signal::Hangup` 重新加载配置），请使用 `console.trap` 注册回调。信号回调会在命令 await 期间在命令的任务上执行，因此请保持回调简短，并在主循环中处理清理工作：

```rust
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use laravel::console::Signal;

let reload = Arc::new(AtomicBool::new(false));
let flag = Arc::clone(&reload);

console.trap(Signal::Hangup, move |_| {
    flag.store(true, Ordering::Relaxed);
})?;
```

`Signal::Interrupt` 在所有平台上处理 Ctrl+C。在 Unix 上，你还可以捕获 `Terminate`、`Hangup`、`Quit`、`User1` 和 `User2`。

<a name="long-running-commands"></a>
### 长时运行命令

诸如 `serve`、`queue:work` 或自定义订阅源轮询器之类的命令会无限期运行直到被停止。默认情况下，Laravel 会在命令的整个生命周期内将其包装在一个 `command` [Span](logging.md#command-context) 中。对于永不退出的命令，该 Span 会一直保持打开状态，并将所有工作归入单个未完成的[追踪](tracing.md)中。请在属性中添加 `long_running`，使命令在没有外层 Span 的情况下运行：

```rust
use laravel::console::command;
use laravel::prelude::*;
use laravel::task;

use crate::feeds;

/// Fetch new posts from every feed until stopped.
#[command("feeds:watch", long_running)]
pub async fn watch_feeds() -> laravel::Result<()> {
    loop {
        feeds::refresh().await?;

        task::sleep(5.minutes()).await;
    }
}
```

对于[命令结构体](#command-structs)，请在 `impl` 块上编写 `#[laravel::console::command(long_running)]`。

如果长时运行命令在内存中保留了需要定期维护的状态（例如定期刷新到数据库的计数器），可以通过添加 `with_ticks`（例如 `#[command("feeds:watch", long_running, with_ticks)]`）为该命令启用应用的[定时滴答（ticks）](tasks.md#ticks)。在这些滴答内部，进程宿主为 `Host::Command("feeds:watch")`，并且任何标记为 `run_on_shutdown` 的滴答都会在命令退出时最后运行一次。

<a name="background-work"></a>
## 后台工作

控制台命令和[调度回调](scheduling.md)可以像 HTTP 处理函数一样，使用 `task::background` 或 `event::dispatch_background` 启动[后台工作](tasks.md#managed-background-work)。当命令返回时，Laravel 会等待正在进行的后台工作完成后再退出。例如，下面这个命令在后台向 Webhook 播报文章：

```rust
use laravel::console::{Console, command};
use laravel::http::client;
use laravel::task;
use serde_json::json;

use crate::models::Post;

/// Announce a published post to the newsletter service.
#[command("posts:announce")]
pub async fn announce_post(id: i64, console: &mut Console) -> laravel::Result<()> {
    let post = Post::find_or_fail(id).await?;
    let title = post.title.clone();

    task::background(async move {
        client::post("https://example.com/webhooks/announcements")
            .json(json!({ "post_id": post.id, "title": post.title }))
            .ensure_successful()
            .await?;

        Ok(())
    })?;

    console.success(format!("Announcing `{title}`."));

    Ok(())
}
```

Laravel 最多等待 `SERVER_SHUTDOWN_TIMEOUT`（默认为 20 秒），按 Ctrl+C 或发送 `SIGTERM` 会提前结束等待。后台任务的失败会发送到你的[错误处理器](errors.md#reporting-errors)，而不会改变命令的退出状态。

<a name="testing-commands"></a>
## 测试命令

要测试命令，请将命令字符串（`laravel` 后面的部分）传给 `app.command`：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Post, User};

#[laravel::test]
async fn it_publishes_a_post(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let post = create!(Post {
        title: "My first post",
        user: &user,
    })
    .await?;

    app.command(&format!("posts:publish {}", post.id))
        .await
        .assert_successful()
        .assert_error_output_contains("published.");

    Ok(())
}
```

命令在测试进程中执行，返回的断言辅助对象会分别捕获 stdout 和 stderr。`line` 和 `table` 输出到 stdout（`assert_output_contains`），而状态消息、提示和进度条输出到 stderr（`assert_error_output_contains`）。使用 `assert_output_missing`、`assert_error_output_missing` 和 `assert_no_output` 检查缺失的输出，使用 `assert_exit_code` 或 `assert_failed` 验证退出码。

`app.command` 会使用类似 Shell 的引号规则拆分字符串，而不会实际调用 Shell。要直接传入精确的参数字符串，请使用 `app.command_args(["posts:publish", "42", "--force"])`。

要测试交互式提示，请在 await 之前按命令询问的顺序编排好回答：

```rust
#[laravel::test]
async fn it_creates_a_user(app: Application) {
    app.command("user:create")
        .expects_question("What is the user's name?", "Taylor")
        .expects_question("What is their email address?", "taylor@laravel.com")
        .expects_password("Choose a password", "secret-password")
        .expects_confirmation("Create the user?", true)
        .await
        .assert_successful();
}
```

对于菜单，请使用 `expects_choice` 和 `expects_multiselect`，传入底层的选项值（如 `Environment::Staging`）。一旦你编排了任何回答，就必须为命令询问的每一个提示都编排回答；未使用的预期、意外出现的提示或未通过验证的回答都会导致测试失败。未编排回答时，每个提示都会使用其默认值。

要测试信号捕获，请使用 `sends_signal` 发送模拟信号：

```rust
use laravel::console::Signal;

app.command("posts:prune")
    .sends_signal(Signal::Interrupt)
    .await
    .assert_successful();
```

测试不会等待命令的[后台工作](#background-work)。

> [!WARNING]
> 命令在测试中会执行其真实的副作用。例如，不带 `--show` 运行 `key:generate` 会修改工作目录中的 `.env`。`serve` 无法在测试内部运行；请改用 [HTTP 测试](testing.md#making-requests)来测试你的路由。
