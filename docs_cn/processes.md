# 进程

- [简介](#introduction)
- [运行进程](#running-processes)
    - [失败的进程](#failed-processes)
    - [Shell 命令](#shell-commands)
- [进程选项](#process-options)
    - [工作目录](#working-directory)
    - [超时](#timeouts)
    - [环境变量](#environment-variables)
    - [标准输入](#input)
- [在进程运行时读取输出](#process-output)
- [启动进程](#starting-processes)
    - [随输出到达实时读取](#reading-output-as-it-arrives)
    - [等待特定输出](#waiting-for-output)
    - [信号与停止](#signals-and-stopping)
- [并发进程](#concurrent-processes)
- [测试](#testing)
    - [模拟结果](#faking-results)
    - [模拟失败](#faking-failures)
    - [防止意外进程](#preventing-stray-processes)
    - [可用断言](#available-assertions)

<a name="introduction"></a>
## 简介

Laravel 的 `laravel::process` 模块提供了一套富有表现力的 API，用于从应用中调用外部进程（如 `ffmpeg` 或 `git`）。它会捕获 stdout、stderr 和退出码，强制执行超时限制，在调用请求被取消时终止子进程，并允许你在测试中模拟外部命令，使测试套件不依赖于已安装的二进制文件。

<a name="running-processes"></a>
## 运行进程

使用 `process::run` 执行命令并等待其完成。以数组形式传入参数，使每一项直接传递给程序而无需调用 Shell：

```rust
use laravel::process;

pub async fn show() -> laravel::Result<String> {
    let result = process::run(["git", "log", "-1", "--format=%h %s"]).await?;

    Ok(result.output().into_owned())
}
```

使用以下方法检查返回的 `ProcessResult`：

```rust
result.command();       // "git log -1 '--format=%h %s'"
result.successful();    // exited with code 0
result.failed();        // exited with another code, or was killed
result.exit_code();     // Some(0), or None when killed
result.output();        // standard output, as text
result.error_output();  // standard error, as text
result.see_in_output("Merge");
result.see_in_error_output("warning");
```

对于输出图片等二进制数据的程序，请使用 `output_bytes()` 和 `error_output_bytes()` 读取原始字节。

<a name="failed-processes"></a>
### 失败的进程

非零退出码会返回 `Ok(result)` 而非错误。有些命令在正常操作中会使用非零退出码，例如 `grep` 在没有匹配行时返回 `1`。当非零退出码应当被视为失败时，请链式调用 `ensure_successful()` 将其转换为 `ProcessFailed` 错误：

```rust
use laravel::process;

let result = process::run(["git", "pull"]).await?.ensure_successful()?;
```

`ProcessFailed` 在其消息中包含了命令、退出码和末尾输出，使失败原因在日志中一目了然。从处理函数返回它会生成 `500` 响应；可使用 `error.is::<ProcessFailed>()` 直接检查。

当无法启动二进制文件（例如未安装该程序导致 `io::ErrorKind::NotFound`）或进程[超时](#timeouts)（`ProcessTimedOut`）时，`run` 本身会返回错误。你可以使用 `downcast_ref` 检查返回的 `laravel::Error` 以处理特定失败：

```rust
use std::io;

use laravel::process::{self, ProcessTimedOut};

match process::run(["ffmpeg", "-i", "clip.mp4", "thumb.jpg"]).await {
    Ok(result) => {
        result.ensure_successful()?;
    }
    Err(error) => {
        if let Some(timed_out) = error.downcast_ref::<ProcessTimedOut>() {
            tracing::warn!(
                output = %timed_out.result().output(),
                "thumbnail generation timed out"
            );

            return Ok(());
        }

        if let Some(io) = error.downcast_ref::<io::Error>()
            && io.kind() == io::ErrorKind::NotFound
        {
            tracing::error!("ffmpeg is not installed");

            return Ok(());
        }

        return Err(error);
    }
}
```

<a name="shell-commands"></a>
### Shell 命令

当你需要管道、重定向或通配符等 Shell 特性时，请使用 `Process::shell`（在 Unix 上为 `sh -c`，在 Windows 上为 `cmd /C`）：

```rust
use laravel::process::Process;

let result = Process::shell("cat storage/logs/*.log | grep -c ERROR")
    .run()
    .await?;
```

> [!WARNING]
> 切勿将不受信任的输入插值到 Shell 命令中。`Process::shell(format!("convert {name} thumbnail.png"))` 会导致命令注入漏洞。请改将用户输入作为独立参数传给 `Process::new`，这样它绝不会被 Shell 解释执行。

<a name="process-options"></a>
## 进程选项

在调用 `run` 之前，构建 `Process` 构建器以自定义工作目录、超时时间、环境变量或标准输入：

```rust
use laravel::prelude::*;
use laravel::process::Process;

let result = Process::new(["bash", "import.sh"])
    .path("scripts")
    .timeout(2.minutes())
    .env("IMPORT_PATH", "storage/imports")
    .run()
    .await?;
```

<a name="working-directory"></a>
### 工作目录

默认情况下，进程在应用的[根目录](configuration.md#the-base-path)中运行。调用 `path` 可在其他工作目录中运行进程。例如，传入 `"frontend"` 会在应用根目录下的 `frontend` 目录中运行进程。你也可以传入绝对路径，在应用外部的目录中运行进程：

```rust
use laravel::process::Process;

let result = Process::new(["npm", "run", "build"])
    .path("frontend")
    .run()
    .await?;

let result = Process::new(["git", "status"])
    .path("/tmp/builds")
    .run()
    .await?;
```

<a name="timeouts"></a>
### 超时

默认情况下，Laravel 会在 60 秒后终止进程并返回 `ProcessTimedOut`。使用 `timeout` 调整此限制，使用 `forever()` 禁用超时，或使用 `idle_timeout` 停止在指定时间内没有产生任何输出的进程：

```rust
use laravel::prelude::*;
use laravel::process::Process;

Process::new(["bash", "import.sh"])
    .timeout(10.minutes())
    .idle_timeout(30.seconds())
    .run()
    .await?;
```

在 `ProcessTimedOut` 上，`error.result()` 暴露终止前捕获的输出，`error.is_idle()` 告诉你是否是由空闲超时触发的。

<a name="environment-variables"></a>
### 环境变量

进程会继承应用的环境变量，包括从 `.env` 加载的变量。使用 `env` 或 `envs` 设置变量，使用 `remove_env` 从子进程中剥离继承的变量。传给 `env` 或 `envs` 的任何变量都会覆盖同名的现有或继承变量：

```rust
use laravel::process::Process;

Process::new(["bash", "import.sh"])
    .env("IMPORT_PATH", "storage/imports")
    .envs([("BATCH_SIZE", "500"), ("DRY_RUN", "1")])
    .remove_env("AWS_SECRET_ACCESS_KEY")
    .run()
    .await?;
```

调用不受信任的程序时，请调用 `without_inheriting_env()` 并仅传入程序所需的变量（通常包括 `PATH`），以防止泄露 `APP_KEY` 等机密信息：

```rust
Process::new(["node", "render.js"])
    .without_inheriting_env()
    .env("NODE_ENV", "production")
    .env("PATH", "/usr/local/bin:/usr/bin:/bin")
    .run()
    .await?;
```

<a name="input"></a>
### 标准输入

使用 `input` 向进程传递标准输入，它会写入字节并关闭 stdin。如果不调用 `input`，stdin 会立即关闭，使程序绝不会因等待输入而挂起：

```rust
use laravel::process::Process;

let result = Process::new(["wc", "-l"])
    .input("Taylor\nAbigail\n")
    .run()
    .await?;
```

<a name="process-output"></a>
## 在进程运行时读取输出

对于长时间运行的构建或导入（例如在[控制台命令](console.md)内部），请向 `on_output` 传入回调，以便在 stdout 和 stderr 数据块到达时实时接收：

```rust
use laravel::process::{OutputKind, Process};

Process::new(["npm", "run", "build"])
    .on_output(|output| match output.kind() {
        OutputKind::Stdout => print!("{}", output.text()),
        OutputKind::Stderr => eprint!("{}", output.text()),
    })
    .run()
    .await?;
```

每个数据块包含操作系统一次性传递的字节，可能跨越不完整行或多行；如果需要逐行处理，请自行缓冲并按换行符拆分。

如果进程写入大量输出而你不希望将其缓存在内存中，请链式调用 `.quietly()`。`on_output` 仍会收到每个数据块，而最终的 `ProcessResult` 会省略缓存的输出：

```rust
use laravel::process::Process;

Process::new(["pg_dump", "production"])
    .quietly()
    .on_output(|output| print!("{}", output.text()))
    .run()
    .await?
    .ensure_successful()?;
```

<a name="starting-processes"></a>
## 启动进程

要在执行其他工作的同时异步启动进程，请调用 `start()` 获取 `RunningProcess` 句柄，然后在需要其 `ProcessResult` 时 await `wait()`：

```rust
use laravel::process::Process;

let import = Process::new(["bash", "import.sh"]).forever().start()?;

// Perform other work while the import runs...

let result = import.wait().await?.ensure_successful()?;
```

调用 `id()` 查看操作系统进程 ID，调用 `running()` 检查进程是否仍在运行。

<a name="reading-output-as-it-arrives"></a>
### 随输出到达实时读取

在 `RunningProcess` 上调用 `chunks()` 将其输出作为异步流消费，以便在每个数据块到达时对其执行 `await` 操作：

```rust
use laravel::process::Process;
use laravel::stream::StreamExt;

let mut import = Process::new(["bash", "import.sh"]).forever().start()?;
let mut chunks = import.chunks();

while let Some(output) = chunks.next().await {
    // Handle output.text() or output.bytes()...
}

let result = import.wait().await?;
```

每个进程只能调用一次 `chunks()`。要在流式读取期间响应取消或其他事件，请在 [`task::select!`](tasks.md#concurrent-operations) 中轮询该流。

<a name="waiting-for-output"></a>
### 等待特定输出

对于在启动后持续运行的后台守护进程或服务器，请使用 `wait_until` 读取输出块直到满足谓词。匹配时返回 `true`，如果进程在此之前退出则返回 `false`：

```rust
use laravel::process::Process;

let mut server = Process::new(["node", "bootstrap/ssr/app.js"])
    .forever()
    .start()?;

if !server
    .wait_until(|output| output.text().contains("Listening"))
    .await
{
    server.wait().await?.ensure_successful()?;
}
```

请保持匹配模式简短，因为较长的字符串可能会被拆分到两个输出块中。

<a name="signals-and-stopping"></a>
### 信号与停止

使用 `stop(grace_period)` 优雅地停止正在运行的进程。在 Unix 上，Laravel 会发送 `Signal::Terminate`，如果宽限期过后进程仍未退出则强制杀死它；在 Windows 上，它会立即终止进程。与 `wait` 一样，`stop` 返回一个 `ProcessResult`：

```rust
use laravel::prelude::*;
use laravel::process::Process;

let server = Process::new(["node", "bootstrap/ssr/app.js"])
    .forever()
    .start()?;

// ...

let result = server.stop(10.seconds()).await?;
```

在 Unix 上，可以使用 `signal` 发送任意 [`Signal`](console.md#handling-signals)：

```rust
use laravel::console::Signal;

server.signal(Signal::User2)?;
```

丢弃 `RunningProcess` 或取消正在进行的 `run`、`wait` 或 `stop` Future（例如当 HTTP 客户端断开连接时）会自动终止子进程，并在 Unix 上同时终止其派生的进程组。

<a name="concurrent-processes"></a>
## 并发进程

使用 [`task::try_join!`](tasks.md#concurrent-operations) 并发运行多个进程。如果任何进程启动失败或超时，`try_join!` 会返回该错误并终止其他进程：

```rust
use laravel::process;
use laravel::task;

let (users, posts) = task::try_join!(
    process::run(["bash", "import-users.sh"]),
    process::run(["bash", "import-posts.sh"]),
)?;

println!("{}", users.output());
```

<a name="testing"></a>
## 测试

在测试中调用 `process::fake()` 以记录外部命令而不实际执行它们。默认情况下，每个被模拟的进程都会以空输出成功返回：

```rust
use laravel::process;
use laravel::testing::prelude::*;

#[laravel::test]
async fn importing_runs_the_script(app: Application) {
    let processes = process::fake();

    app.post("/imports").await.assert_ok();

    processes.assert_ran("bash import.sh");
}
```

在测试应用期间保持返回的模拟句柄存活；丢弃它会恢复真实的进程执行。

<a name="faking-results"></a>
### 模拟结果

使用 `.with(pattern, result)` 按注册顺序为匹配通配符模式（`*` 匹配任意文本）的命令模拟结果。传入字符串、`process::result()`、`process::sequence` 或接收 `&Invocation` 的闭包：

```rust
use laravel::process::{self, Invocation};

let processes = process::fake()
    .with("git rev-parse *", "a1b2c3\n")
    .with(
        "bash import.sh",
        process::result()
            .output("Importing...\n")
            .error_output("No such file\n")
            .exit_code(1),
    )
    .with("ls *", process::sequence(["first\n", "second\n"]))
    .with("wc -l", |process: &Invocation| {
        let lines = process
            .input()
            .unwrap_or_default()
            .iter()
            .filter(|byte| **byte == b'\n')
            .count();

        process::result().output(format!("{lines}\n"))
    });
```

一旦 `process::sequence` 耗尽所有结果，任何后续匹配的命令都会返回错误。当你的代码使用 `on_output` 或 `chunks` 流式读取输出时，Laravel 会逐行投递模拟输出。

<a name="faking-failures"></a>
### 模拟失败

使用 `timed_out()` 模拟超时（以 `ProcessTimedOut` 失败），或使用 `failed_to_start(kind)` 模拟启动失败（以 `io::Error` 失败）：

```rust
use std::io;

use laravel::process;

let processes = process::fake()
    .with("ffmpeg *", process::result().output("frame=120\n").timed_out())
    .with(
        "convert *",
        process::result().failed_to_start(io::ErrorKind::NotFound),
    )
    .with(
        "rsync *",
        process::sequence([process::result().timed_out(), process::result()]),
    );
```

在 `process::sequence` 中将失败与成功配对，可以让你测试重试逻辑。

<a name="preventing-stray-processes"></a>
### 防止意外进程

调用 `prevent_stray_processes` 可使任何未匹配显式 `.with(..)` 模式的命令失败：

```rust
use laravel::process;

let processes = process::fake()
    .with("git *", "")
    .prevent_stray_processes();
```

<a name="available-assertions"></a>
### 可用断言

当进程模拟处于激活状态时，Laravel 会记录应用调用的每条命令，以便你验证运行了哪些进程、运行了多少次以及运行顺序。你可以直接在 `process::fake()` 返回的句柄上链式调用断言，传入命令模式或用于自定义检查的闭包：

```rust
use laravel::prelude::*;
use laravel::process;

let processes = process::fake();

// Exercise your application...

processes
    .assert_ran("git pull")
    .assert_ran_times("git pull", 1)
    .assert_not_ran("git push")
    .assert_ran_in_order(["git pull", "bash import.sh"])
    .assert_ran_where(|process| {
        process.command() == "bash import.sh"
            && process.timeout() == Some(5.minutes().into())
    });

processes.assert_nothing_ran();
```

`Invocation` 暴露了 `command`、`program`、`arguments`、`path`、`timeout`、`env` 和 `input`。由于命令字符串会为包含空格的参数加上引号（例如 `convert 'my photo.png' thumbnail.png`），在检查精确的参数列表时请直接比较 `program()` 和 `arguments()`：

```rust
processes.assert_ran_where(|process| {
    process.program() == "convert"
        && process.arguments() == ["my photo.png", "thumbnail.png"]
});
```
