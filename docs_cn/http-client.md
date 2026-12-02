# HTTP 客户端

- [简介](#introduction)
- [发起请求](#making-requests)
    - [响应](#responses)
    - [请求数据](#request-data)
    - [附加文件](#attaching-files)
    - [请求头](#headers)
    - [身份认证](#authentication)
    - [基础 URL 与可复用请求](#base-urls-and-reusable-requests)
    - [URL 参数](#url-parameters)
    - [超时](#timeouts)
    - [重试](#retries)
    - [错误处理](#error-handling)
- [并发请求](#concurrent-requests)
- [流式响应](#streaming-responses)
    - [服务端推送事件（SSE）](#server-sent-events)
- [配置客户端](#configuring-the-client)
    - [传输选项](#transport-options)
    - [专用客户端](#dedicated-clients)
- [日志记录](#logging)
- [测试](#testing)
    - [模拟响应](#faking-responses)
    - [响应序列](#response-sequences)
    - [模拟回调](#fake-callbacks)
    - [模拟流式响应](#faking-streamed-responses)
    - [检查请求](#inspecting-requests)
    - [意外请求](#stray-requests)

<a name="introduction"></a>
## 简介

Laravel 基于 [reqwest](https://docs.rs/reqwest) 提供了一个富有表现力的 HTTP 客户端，用于向外部 API 和 Web 服务发起出站请求。它内置了合理的超时时间、可配置的重试机制和一等的错误处理，并允许你在测试中模拟出站响应，使测试套件绝不会触及真实网络。

所有客户端函数和类型都位于 `laravel::http::client` 模块中。

<a name="making-requests"></a>
## 发起请求

使用 `get`、`post`、`put`、`patch`、`delete` 或 `head` 发起请求，链式调用所需选项，然后 await 它：

```rust
use laravel::http::client;

let response = client::get("https://example.com/users").await?;
```

await 会发送请求并读取完整的响应体。诸如 `404` 或 `500` 之类的 HTTP 错误状态码仍会返回 `Ok(response)`；仅当请求无法发送或超时时 `?` 才会失败。若要自动将非 2xx 状态码转换为错误，请参阅[错误处理](#error-handling)。

你可以在处理函数、控制台命令、队列任务和监听器中发送请求。在你自己派生的任务内部，请使用 [`laravel::task::spawn`](tasks.md#spawned-tasks) 而非 `tokio::spawn`，以便任务继承应用的 HTTP 客户端上下文。

<a name="responses"></a>
### 响应

`Response` 提供以下方法用于检查服务器回复：

| 方法 | 返回值 |
| --- | --- |
| `status()` | `StatusCode`，可直接与整数比较（`response.status() == 404`）。 |
| `successful()` | 2xx 状态码返回 `true`。 |
| `redirect()` | 3xx 状态码返回 `true`。 |
| `failed()` | 4xx 或 5xx 状态码返回 `true`。 |
| `client_error()`, `server_error()` | 分别在 4xx 或 5xx 状态码时返回 `true`。 |
| `header("x-name")` | 以 `Option<&str>` 形式返回响应头的值。 |
| `headers()` | 以 `&HeaderMap` 形式返回所有响应头。 |
| `url()` | 跟随重定向后的最终 URL。 |
| `bytes()`, `text()` | 以 `&Bytes` 或 `&str` 形式返回响应体。 |
| `json::<T>()` | 从 JSON 反序列化响应体，返回 `Result<T, Error>`。 |

由于请求解析完成时响应体已经缓冲，因此 `json()` 和 `text()` 是同步的。将 JSON 解码为你自己的结构体，或在只需少数几个字段时解码为 `serde_json::Value`：

```rust
use laravel::http::client;
use serde::Deserialize;

#[derive(Deserialize)]
pub struct GitHubUser {
    pub login: String,
    pub name: String,
}

let user: GitHubUser = client::get("https://api.github.com/users/taylorotwell")
    .await?
    .json()?;

let raw: serde_json::Value = client::get("https://api.github.com/users/taylorotwell")
    .await?
    .json()?;

let name = &raw["name"];
```

<a name="request-data"></a>
### 请求数据

使用 `json` 将任意实现了 `Serialize` 的值作为 JSON 请求体发送：

```rust
use laravel::http::client;
use serde_json::json;

client::post("https://example.com/users")
    .json(json!({ "name": "Steve", "role": "Network Administrator" }))
    .await?;
```

使用 `query` 从键值对、`json!` 对象或 `Serialize` 结构体附加查询字符串参数（会自动省略 `None` 字段）：

```rust
use laravel::http::client;
use serde::Serialize;
use serde_json::json;

client::get("https://example.com/users")
    .query([("name", "Taylor"), ("role", "admin")])
    .await?;

client::get("https://example.com/users")
    .query(json!({ "name": "Taylor", "page": 2 }))
    .await?;

#[derive(Serialize)]
struct Search {
    q: String,
    page: u32,
    sort: Option<String>,
}

client::get("https://example.com/search")
    .query(Search {
        q: "laravel".into(),
        page: 2,
        sort: None,
    })
    .await?;
```

由于 Rust 数组要求元素类型一致，混合值类型时请使用 `json!` 或 `Serialize` 结构体，或链式调用多个 `.query(..)`。

使用 `form` 发送 URL 编码表单请求体，使用 `body` 发送带显式内容类型的原始请求体，或使用 `body_file` 直接从磁盘流式传输文件而不将其缓存在内存中：

```rust
client::post("https://example.com/users")
    .form([("name", "Sara"), ("role", "Privacy Consultant")])
    .await?;

client::put("https://example.com/notes/1")
    .body("Remember the milk.", "text/plain")
    .await?;

client::put("https://example.com/backups/latest")
    .body_file("storage/app/backup.zip", "application/zip")
    .await?;
```

<a name="attaching-files"></a>
### 附加文件

使用 `attach` 发送 multipart 文件上传，传入表单字段名和 `Attachment`。任何 `form` 字段都会随附加文件一起包含：

```rust
use laravel::http::client::{self, Attachment};

client::post("https://example.com/reports")
    .attach("report", Attachment::from_path("storage/app/reports/q3.pdf"))
    .form([("quarter", "Q3")])
    .await?;
```

`Attachment::from_path` 从磁盘流式读取文件，相对路径会相对于应用根目录解析。`Attachment::from_data(bytes, "avatar.png")` 以指定文件名发送内存字节。除非使用 `named` 和 `mime` 覆盖文件名或 MIME 类型，否则内容类型会根据文件名自动推断：

```rust
Attachment::from_path("storage/app/exports/1234.tmp")
    .named("export.csv")
    .mime("text/csv")
```

你还可以直接从处理函数中转发传入的 `UploadedFile`：

```rust
use laravel::http::{UploadedFile, client};
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct StorePhoto {
    #[validate(required, image)]
    photo: UploadedFile,
}

pub async fn store(Valid(form): Valid<StorePhoto>) -> laravel::Result<Redirect> {
    client::post("https://storage.example.com/photos")
        .attach("photo", &form.photo)
        .await?;

    Ok(Redirect::back())
}
```

请在请求处理函数内部直接转发上传的文件，而不要放到队列任务或后台任务中，因为 Laravel 会在请求完成后[清理临时上传文件](requests.md#keeping-uploaded-files)。

<a name="headers"></a>
### 请求头

使用 `header` 添加单个请求头，或使用 `headers` 一次添加多个请求头。设置请求头会替换同名的任何先前请求头：

```rust
use laravel::http::client;
use serde_json::json;

client::post("https://example.com/users")
    .headers([("x-tenant", "acme"), ("x-locale", "en")])
    .header("idempotency-key", "user-1234")
    .json(json!({ "name": "Taylor" }))
    .await?;
```

使用 `accept` 或简写 `accept_json` 设置 `Accept` 请求头：

```rust
client::get("https://example.com/users").accept_json().await?;

client::get("https://example.com/reports/monthly")
    .accept("text/csv")
    .await?;
```

<a name="authentication"></a>
### 身份认证

你可以使用 Bearer 令牌或 HTTP 基本认证（Basic Authentication）对出站请求进行认证。要将 Bearer 令牌附加到请求的 `Authorization` 请求头（`Authorization: Bearer <token>`），请使用 `token` 方法：

```rust
use laravel::http::client;

let response = client::get("https://api.github.com/user")
    .token("your-token")
    .await?;
```

可以使用 `basic_auth` 方法指定 HTTP 基本认证凭据，它会将用户名和密码 Base64 编码为 `Authorization: Basic` 请求头：

```rust
use laravel::http::client;

let response = client::get("https://example.com/user")
    .basic_auth("taylor@laravel.com", "secret")
    .await?;
```

对于期望自定义认证方案或 API 密钥请求头的 API，请使用 `header` 直接传入该请求头：

```rust
use laravel::http::client;

let response = client::get("https://api.example.com/events")
    .header("x-api-key", "your-api-key")
    .await?;
```

在生产应用中，请将 API 密钥和令牌保存在[自定义配置节](configuration.md#your-own-config-sections)中，并将其注入处理函数或服务，而不要写在源码里：

```rust
// src/config/services.rs
use laravel::config::Section;

#[derive(Clone, Section)]
pub struct GitHub {
    #[env("GITHUB_TOKEN", required)]
    pub token: String,
}
```

```rust
use laravel::config::Section;
use laravel::http::client;

use crate::config::services::GitHub;

pub async fn show(github: Section<GitHub>) -> laravel::Result<String> {
    let response = client::get("https://api.github.com/user")
        .token(&github.token)
        .await?;

    Ok(response.text().into_owned())
}
```

Laravel 会自动将 `Authorization`、`Proxy-Authorization` 和 `Cookie` 请求头的值标记为敏感信息，使其在调试输出中被脱敏。

<a name="base-urls-and-reusable-requests"></a>
### 基础 URL 与可复用请求

当从多处调用同一 API 时，使用 `client::base_url` 构建可复用的 `PendingRequest` 模板。一次性配置好共享的请求头、令牌和错误处理，然后使用相对路径调用 `get`、`post` 及其他 HTTP 方法：

```rust
use laravel::config::Section;
use laravel::http::client::{self, PendingRequest};
use laravel::prelude::*;
use serde_json::json;

use crate::config::services::GitHub;

fn github(config: &GitHub) -> PendingRequest {
    client::base_url("https://api.github.com")
        .token(&config.token)
        .accept_json()
        .ensure_successful()
}

pub async fn show(config: Section<GitHub>) -> laravel::Result<Json<serde_json::Value>> {
    let github = github(&config);

    let user: serde_json::Value = github.get("/user").await?.json()?;

    let repositories: serde_json::Value = github
        .get("/user/repos")
        .query([("per_page", 100)])
        .await?
        .json()?;

    Ok(Json(json!({ "user": user, "repositories": repositories })))
}
```

<a name="url-parameters"></a>
### URL 参数

避免使用 `format!` 将用户输入插值到 URL 中，因为诸如 `../admin` 之类的输入可能会改变目标路径。请改用 `{name}` 占位符并通过 `url_parameters` 传入值，它会将每个参数作为单个路径段进行百分号编码：

```rust
use laravel::http::client;

client::get("https://api.github.com/repos/{owner}/{repo}")
    .url_parameters([("owner", "laravel"), ("repo", "framework")])
    .await?;
```

`url_parameters` 像 `query` 一样接受键值对或 `Serialize` 结构体。使用 `{+name}` 可在不进行路径段编码的情况下展开参数（例如完整的基础 URL）。

<a name="timeouts"></a>
### 超时

默认情况下，请求等待完整响应的超时时间为 30 秒，建立连接的超时时间为 10 秒。使用 `timeout` 可覆盖单个请求的限制：

```rust
use laravel::http::client;
use laravel::prelude::*;

client::get("https://example.com").timeout(3.seconds()).await?;
```

超时的请求会返回 `Error::Connection`，且其中 `error.is_timeout()` 为 `true`。要更改整个应用的默认设置，请[配置客户端](#configuring-the-client)。

<a name="retries"></a>
### 重试

如果你希望 HTTP 客户端在发生连接错误或非 2xx 错误时自动重试请求，请使用 `retry` 方法。传入最大尝试次数以及每次尝试之间的固定延迟或 `Backoff::exponential` 指数退避延迟：

```rust
use laravel::http::client::{self, Backoff};
use laravel::prelude::*;
use serde_json::json;

client::post("https://example.com/webhooks")
    .json(json!({ "event": "order.shipped" }))
    .retry(3, 100.milliseconds())
    .await?;

client::get("https://example.com")
    .retry(5, Backoff::exponential(100.milliseconds())) // 100ms, 200ms, 400ms, 800ms
    .await?;
```

如果所有尝试都失败，客户端会返回最后一次尝试的错误。

当 `429` 或 `503` 响应包含 `Retry-After` 响应头（秒数或 HTTP 日期）时，只要等待时间在请求的 [timeout](#timeouts) 或 `total_timeout` 预算内，Laravel 就会至少等待那么长时间再重试。如果请求的延迟超过剩余预算，客户端会立即停止重试并返回错误，以便你进行处理或重新入队。

由于每次尝试都有自己的[超时时间](#timeouts)，多次重试可能会超出处理函数的延迟预算。使用 `total_timeout` 可限制所有尝试和退避延迟的总持续时间：

```rust
use laravel::http::client::{self, Backoff};
use laravel::prelude::*;

client::get("https://api.github.com/users/taylorotwell")
    .timeout(2.seconds())
    .retry(5, Backoff::exponential(200.milliseconds()))
    .total_timeout(5.seconds())
    .await?;
```

使用 `total_timeout(5.seconds())` 时，即使单次尝试上限为 2 秒，当剩余预算还有 3 秒时仍会遵守 3 秒的 `Retry-After`，而 24 小时的 `Retry-After` 则会立即失败。

要仅针对特定错误重试，请向 `retry_when` 传入谓词（尝试次数从 1 开始计数）：

```rust
use laravel::http::client::{self, Error};
use laravel::prelude::*;

client::get("https://example.com")
    .retry(3, 100.milliseconds())
    .retry_when(|error, _attempt| matches!(error, Error::Connection(_)))
    .await?;
```

> [!WARNING]
> 重试会重新发送相同的 HTTP 请求。请仅对幂等操作或受幂等键保护的请求进行重试。

<a name="error-handling"></a>
### 错误处理

默认情况下，4xx 和 5xx 响应会返回 `Ok(response)`。调用 `ensure_successful` 可将任何非 2xx 状态码转换为 `Error::Status`：

```rust
use laravel::http::client;

let user: serde_json::Value = client::get("https://api.github.com/users/taylorotwell")
    .ensure_successful()
    .await?
    .json()?;
```

你也可以在检查响应后调用 `response.ensure_successful()?`。

`client::Error` 将失败分为四个变体：

| 变体 | 原因 |
| --- | --- |
| `Error::Connection` | 未收到响应（主机不可达、TLS 失败或超时）。 |
| `Error::Status` | 使用 `ensure_successful` 或 `retry` 时返回了非 2xx 状态码。调用 `error.response()` 检查响应。 |
| `Error::Decode` | `json()` 无法将响应体反序列化为目标类型。 |
| `Error::Invalid` | 无法构造请求（无效的 URL 或请求头）。 |

对 `client::Error` 进行模式匹配以处理特定失败情况：

```rust
use laravel::http::client::{self, Error};

let request = client::get("https://api.github.com/users/taylorotwell")
    .ensure_successful();

match request.await {
    Ok(response) => {
        // ...
    }
    Err(Error::Connection(error)) if error.is_timeout() => {
        // ...
    }
    Err(Error::Status(response)) if response.status() == 404 => {
        // ...
    }
    Err(error) => return Err(error.into()),
}
```

当通过 `?` 转换为 `laravel::Error` 并从处理函数返回时，Laravel 会[报告](errors.md)该失败并响应 `500`，同时记录 URL 和响应体的开头部分：

```text
the HTTP request to https://api.example.com/users returned 404 Not Found: {"message":"Not found"}
```

<a name="concurrent-requests"></a>
## 并发请求

当你需要来自多个独立端点的响应时，可通过调用 `.send()` 获取每个请求的 Future，并使用 [`task::try_join!`](tasks.md#concurrent-operations) 并发发送它们：

```rust
use laravel::http::client;
use laravel::task;

let (repository, release) = task::try_join!(
    client::get("https://api.github.com/repos/laravel/framework").send(),
    client::get("https://api.github.com/repos/laravel/framework/releases/latest").send(),
)?;
```

要在大量请求间限制并发度，请将它们包装在流中并调用 `.buffered(limit)`，它会保留输入顺序：

```rust
use laravel::http::client;
use laravel::stream::{self, StreamExt};

let responses: Vec<_> = stream::iter(["laravel", "symfony", "rust-lang"])
    .map(|org| {
        client::get("https://api.github.com/orgs/{org}")
            .url_parameters([("org", org)])
            .send()
    })
    .buffered(5)
    .collect()
    .await;
```

<a name="streaming-responses"></a>
## 流式响应

对于大型下载或流式 API（如 AI 对话补全），请调用 `stream()` 而非将完整响应体 await 到内存中。响应头一到达，`stream()` 就会解析为 `StreamedResponse`。

调用 `chunks()` 一次迭代响应体中的一个字节块：

```rust
use laravel::http::client;
use laravel::stream::TryStreamExt;

let mut chunks = client::get("https://example.com/exports/orders.csv")
    .ensure_successful()
    .stream()
    .await?
    .chunks();

while let Some(chunk) = chunks.try_next().await? {
    // Process each chunk of bytes...
}
```

你还可以直接将 `chunks()` 管道传输到[文件存储](filesystem.md#streaming-large-files)中，而无需在内存中缓冲下载内容：

```rust
use laravel::http::client;
use laravel::storage;

let response = client::get("https://example.com/exports/orders.csv")
    .ensure_successful()
    .stream()
    .await?;

storage::disk("local")?
    .write_stream("exports/orders.csv", response.chunks())
    .await?;
```

`StreamedResponse` 暴露与 `Response` 相同的 `status()`、`header()` 和状态辅助方法。使用 `chunks()` 消费原始字节，使用 `events()` 消费[服务端推送事件](#server-sent-events)，或使用 `into_response()` 将剩余部分缓冲为常规 `Response`。

流式传输期间，请求的[超时时间](#timeouts)应用于每次读取数据块，而非整个流，因此活跃的长生命周期流不会超时。

<a name="server-sent-events"></a>
### 服务端推送事件（SSE）

许多 AI 和实时 API 以[服务端推送事件（Server-Sent Events）](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)形式流式返回响应。调用 `events()` 会产出每个完整事件，暴露 `data()` 和 `json()`。

例如，下面这个处理函数将流式 OpenAI 补全作为 [`EventStream`](responses.md#event-streams) 响应代理到浏览器：

```rust
use laravel::config::Section;
use laravel::http::client;
use laravel::http::sse::EventStream;
use laravel::stream::TryStreamExt;
use serde_json::json;

use crate::config::services::OpenAi;

pub async fn chat(openai: Section<OpenAi>) -> laravel::Result<EventStream> {
    let mut events = client::post("https://api.openai.com/v1/chat/completions")
        .token(&openai.key)
        .json(json!({
            "model": "gpt-6.2-sol",
            "stream": true,
            "messages": [{ "role": "user", "content": "Write a haiku about Rust." }],
        }))
        .ensure_successful()
        .stream()
        .await?
        .events();

    Ok(EventStream::channel(async move |sender| {
        while let Some(event) = events.try_next().await? {
            if event.data() == "[DONE]" {
                break;
            }

            let delta: serde_json::Value = event.json()?;

            if let Some(content) = delta["choices"][0]["delta"]["content"].as_str() {
                sender.send(content).await?;
            }
        }

        Ok(())
    }))
}
```

<a name="configuring-the-client"></a>
## 配置客户端

`laravel::http::client` 中的所有顶层辅助函数（`client::get`、`client::post`、`client::base_url` 等）都通过由应用管理的单个共享 `Client` 分发请求。共享同一个 `Client` 可让应用中的各处请求复用连接池中的 TCP 和 TLS 连接、默认超时和请求钩子。

开箱即用时，共享客户端使用以下默认值：

| 设置 | 默认值 |
| --- | --- |
| `timeout` | 30 秒 |
| `connect_timeout` | 10 秒 |
| `user_agent` | `Laravel-Rust/<version>` |

要在整个应用中自定义这些默认值，请在 `src/app.rs` 的 `.with_services` 中构造一个 `Client` 并使用 `app.instance` 注册它：

```rust
use laravel::http::client::Client;
use laravel::prelude::*;

Application::configure()
    .with_services(|app| {
        app.instance(
            Client::new()
                .timeout(10.seconds())
                .connect_timeout(5.seconds())
                .user_agent("Acme/1.0")
                .before_sending(|request| request.header("x-tenant", "acme"))
                .after_response(|response| {
                    tracing::debug!(status = %response.status(), "API response");
                }),
        );
    })
```

使用 `app.instance`（而非懒加载的 `singleton`）注册客户端，可确保如果其他服务在应用启动期间发送 HTTP 请求，该客户端已经可用。

生命周期钩子允许你检查或转换通过客户端的每个出站请求和响应。`before_sending` 钩子在每次请求分发前按注册顺序运行，`after_response` 钩子则会观察返回的每个响应，包括每次重试以及测试中的模拟响应。

如果某个 `before_sending` 钩子只应应用于特定 API，请在修改请求前检查 `request.url()`：

```rust
use laravel::http::client::Client;

let client = Client::new().before_sending(|request| {
    if request
        .url()
        .is_ok_and(|url| url.host_str() == Some("api.example.com"))
    {
        request.token("secret")
    } else {
        request
    }
});
```

<a name="transport-options"></a>
### 传输选项

当你需要直接配置底层 `reqwest` 传输层时（例如添加自定义 CA 证书、配置双向 TLS 或 HTTP 代理，或更改重定向策略），请向 `configure_transport` 传入一个闭包。该闭包接收 reqwest 的 `ClientBuilder` 并返回配置后的构建器。

请从 `laravel::http::client::reqwest` 导入 reqwest 类型，以确保你的代码始终与 Laravel 捆绑的 reqwest 版本匹配：

```rust
use laravel::http::client::{Client, reqwest};

let client = Client::new().configure_transport(|transport| {
    transport.redirect(reqwest::redirect::Policy::none())
});
```

你也可以在单个请求上调用 `configure_transport`，而不是在共享 `Client` 上调用。这样做会为该请求创建一个独立的连接池，而不会影响应用中的其他请求。

<a name="dedicated-clients"></a>
### 专用客户端

有时单个第三方集成需要自己的 `User-Agent`、更严格的超时、自定义 TLS 证书或不同的重定向策略，而你不希望这些设置应用到所有出站请求。在这种情况下，你可以构造一个专用 `Client`，并直接在其上调用 `get`、`post`、`base_url` 及其他请求方法。

由于每个 `Client` 都维护自己的连接池，请避免在每次请求处理函数中构造新的客户端。相反，请将专用 `Client` 包装在[服务](container.md)中，在 `src/app.rs` 中注册一次，并在需要的地方注入它：

```rust
// src/services/reports.rs
use laravel::http::client::Client;
use laravel::prelude::*;

pub struct ReportsClient {
    http: Client,
}

impl ReportsClient {
    pub fn new() -> Self {
        Self {
            http: Client::new()
                .timeout(60.seconds())
                .user_agent("Acme Reports/1.0"),
        }
    }

    pub async fn monthly(&self) -> laravel::Result<String> {
        let response = self
            .http
            .get("https://reports.example.com/monthly")
            .ensure_successful()
            .await?;

        Ok(response.text().into_owned())
    }
}
```

在 `src/app.rs` 中注册该服务，然后在处理函数中使用 `Inject` 解析它：

```rust
// src/app.rs
use laravel::prelude::*;

use crate::services::reports::ReportsClient;

Application::configure()
    .with_services(|app| {
        app.instance(ReportsClient::new());
    })
```

```rust
use laravel::prelude::*;

use crate::services::reports::ReportsClient;

pub async fn show(reports: Inject<ReportsClient>) -> laravel::Result<String> {
    reports.monthly().await
}
```

即使请求是通过专用 `Client` 发送的，`client::fake()` 在你的[测试](#testing)中仍会自动拦截它们。

<a name="logging"></a>
## 日志记录

HTTP 客户端会为每个出站请求在 `laravel::http::client` 目标下发出一条 `debug` 日志，记录请求方法、URL、状态码和 `duration_ms`（或失败原因）。使用 `LOG_LEVEL=info,laravel::http::client=debug` 启用它。凭据和查询字符串会自动从记录的 URL 和错误消息中剥离，以防 API 密钥泄露。

启用[分布式追踪](tracing.md#traces-across-services)时，请求的每次尝试都会创建自己的 Span 并发送自己的 W3C `traceparent` 请求头，因此重试的请求会为每次尝试显示一个 Span。

<a name="testing"></a>
## 测试

<a name="faking-responses"></a>
### 模拟响应

在测试中调用 `client::fake()` 以拦截出站请求并返回模拟响应，而无需触及网络。默认情况下，每个请求都会收到一个空的 `200` 响应：

```rust
use laravel::http::client;
use laravel::testing::prelude::*;

#[laravel::test]
async fn shows_a_github_profile(app: Application) {
    let http = client::fake();

    app.get("/profile").await.assert_ok();

    http.assert_sent_count(1);
}
```

在测试应用期间保持返回的模拟句柄存活；丢弃它会恢复真实网络请求。每个测试的模拟对象都隔离在其所属应用内，因此并发测试绝不会互相干扰。

向 `.with(..)` 传入 URL 模式以返回自定义响应。模式匹配 URL 中的任意位置并支持 `*` 通配符，按注册顺序匹配。响应可以是状态码、字符串、JSON 值或 `client::response()` 构建器：

```rust
use serde_json::json;

let http = client::fake()
    .with(
        "api.github.com/users/*",
        json!({ "login": "taylorotwell", "name": "Taylor Otwell" }),
    )
    .with(
        "api.stripe.com/*",
        client::response()
            .status(402)
            .json(json!({ "error": "card_declined" })),
    )
    .with("example.com/health", 503)
    .with("*", "Hello World");
```

使用 `client::failed_connection()` 模拟网络故障，它会返回 `Error::Connection`：

```rust
let http = client::fake().with("api.github.com/*", client::failed_connection());
```

模拟的请求仍会执行客户端钩子和重试逻辑，只是重试之间不会实际休眠。

> [!NOTE]
> `client::fake()` 仅拦截通过 `laravel::http::client` 发送的请求。自行创建内部 HTTP 客户端的第三方 SDK 会绕过此模拟。

<a name="response-sequences"></a>
### 响应序列

使用 `client::sequence()` 为同一 URL 模式返回一系列不同的响应，这非常适合测试重试逻辑：

```rust
use laravel::http::client;
use serde_json::json;

let http = client::fake().with(
    "api.github.com/*",
    client::sequence()
        .push(client::failed_connection())
        .push(503)
        .push(json!({ "login": "taylorotwell" })),
);
```

一旦序列耗尽，除非你使用 `when_empty` 配置了回退值，否则后续请求会以 `Error::Invalid` 失败。与 `push` 一样，`when_empty` 接受任何模拟响应值：状态码、字符串、JSON 值、`client::response()` 构建器、`client::failed_connection()` 或[回调闭包](#fake-callbacks)：

```rust
let http = client::fake().with(
    "api.github.com/*",
    client::sequence().push("Hello World").when_empty(
        client::response()
            .status(404)
            .json(json!({ "error": "not_found" })),
    ),
);
```

<a name="fake-callbacks"></a>
### 模拟回调

当模拟响应取决于传入请求时，请向 `with` 传入闭包。该闭包接收 `&Request`，并可返回任何模拟响应值（状态码、字符串、JSON 值或 `client::response()` 构建器）：

```rust
use laravel::http::client::{self, Request};

let http = client::fake().with("api.example.com/*", |request: &Request| {
    if request.has_header("authorization", "Bearer secret") {
        200
    } else {
        401
    }
});
```

你可以在回调内部使用断言中提供的相同 [`Request` 方法](#inspecting-requests)来检查出站请求的任意部分。

<a name="faking-streamed-responses"></a>
### 模拟流式响应

当代码调用 `stream()` 时，模拟响应体会逐行到达。例如，下面这个测试为[聊天处理函数](#server-sent-events)模拟了一个 OpenAI 服务端推送事件流：

```rust
use laravel::http::client;
use laravel::testing::prelude::*;

#[laravel::test]
async fn chat_replies_stream(app: Application) {
    let http = client::fake().with(
        "api.openai.com/*",
        client::response()
            .header("content-type", "text/event-stream")
            .body(concat!(
                "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"lo!\"}}]}\n\n",
                "data: [DONE]\n\n",
            )),
    );

    app.get("/chat")
        .await
        .assert_ok()
        .assert_see("data: Hel")
        .assert_see("data: lo!");
}
```

<a name="inspecting-requests"></a>
### 检查请求

模拟对象在激活期间会记录每个出站请求，包括重试请求。使用 `assert_sent` 验证至少有一个已记录的请求满足谓词：

```rust
use laravel::http::Method;

http.assert_sent(|request| {
    request.method() == Method::POST
        && request.url() == "https://example.com/users"
        && request.has_header("x-tenant", "acme")
        && request.data()["name"] == "Taylor"
});

http.assert_not_sent(|request| request.url().contains("/posts"));
http.assert_sent_count(5);
http.assert_nothing_sent();
```

`Request` 在 `assert_sent` 谓词和[模拟回调](#fake-callbacks)中均暴露完整的出站请求：

| 方法 | 说明 |
| --- | --- |
| `method()` | HTTP `Method`（`GET`、`POST` 等） |
| `url()` | 完整解析后的 URL，包括基础 URL 和查询字符串 |
| `header(name)` | 以 `Option<&str>` 形式返回请求头文本值 |
| `has_header(name, value)` | 请求头是否以指定值发送 |
| `headers()` | 所有出站请求头（`HeaderMap`） |
| `body()` | 原始请求体字节（`&[u8]`） |
| `data()` | 解析后的 JSON、表单或 multipart 文本字段（`serde_json::Value`） |
| `json::<T>()` | 将 JSON 请求体反序列化为类型化结构体 |
| `files()` | 附加的 multipart 文件（`&[SentFile]`） |
| `has_file(name, file_name)` | 是否附加了具有指定字段名和文件名的 multipart 文件 |

例如，使用 `has_file` 检查 multipart 上传：

```rust
http.assert_sent(|request| request.has_file("report", "q3.pdf"));
```

对于自定义断言，`sent()` 返回所有已记录的请求，`recorded()` 返回 `(Request, Response)` 对：

```rust
let [(request, response)] = http.recorded().try_into().unwrap();

assert_eq!(response.status(), 500);
```

<a name="stray-requests"></a>
### 意外请求

未匹配的请求默认会收到一个空的 `200` 响应。调用 `prevent_stray_requests` 可使任何意外请求以 `Error::Invalid` 失败：

```rust
use serde_json::json;

let http = client::fake()
    .with("api.github.com/*", json!({ "login": "taylorotwell" }))
    .prevent_stray_requests();
```

要在拦截其他所有意外请求的同时允许特定的真实主机（例如本地测试服务器），请使用 `allow_stray_requests`：

```rust
use serde_json::json;

let http = client::fake()
    .with("api.github.com/*", json!({ "login": "taylorotwell" }))
    .allow_stray_requests(["http://127.0.0.1:5000/*"]);
```
