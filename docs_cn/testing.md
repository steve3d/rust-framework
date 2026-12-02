# 测试

- [简介](#introduction)
- [编写测试](#unit-and-application-tests)
    - [运行测试](#running-tests)
- [配置测试](#configuring-your-tests)
- [发起请求](#making-requests)
    - [自定义请求头](#customizing-request-headers)
    - [发送输入数据](#sending-input)
    - [上传文件](#uploading-files)
    - [Cookie 与 Session 会话](#cookies-and-sessions)
    - [模拟登录用户](#acting-as-a-user)
    - [跟随重定向](#following-redirects)
    - [重定向回上一页](#redirecting-back)
- [可用断言](#available-assertions)
    - [状态码断言](#status-assertions)
    - [重定向断言](#redirect-assertions)
    - [响应头与下载断言](#header-and-download-assertions)
    - [内容断言](#content-assertions)
    - [验证断言](#validation-assertions)
    - [直接检查响应](#inspecting-responses-directly)
- [测试 JSON API](#testing-json-apis)
    - [流式 JSON 断言](#fluent-json-assertions)
- [测试 Inertia 页面](#testing-inertia-pages)
- [测试视图](#testing-views)
- [测试 Head 元数据](#testing-head-metadata)
- [测试错误](#testing-errors)
- [测试数据库](#testing-the-database)
    - [刷新数据库](#refreshing-the-database)
    - [填充数据库](#seeding-the-database)
    - [数据库断言](#database-assertions)
- [模拟对象（Fakes）](#fakes)
- [替换服务](#swapping-services)
- [时间旅行](#time-travel)
- [不通过请求进行测试](#testing-without-requests)
- [测试控制台命令](#testing-console-commands)

<a name="introduction"></a>
## 简介

Laravel 在设计之初就充分考虑了可测试性。你可以直接通过应用完整的中间件、路由和处理函数栈发送 HTTP 请求，而无需绑定网络端口，然后在几行代码内对返回的响应进行断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_application_returns_a_successful_response(app: Application) {
    app.get("/").await.assert_ok();
}
```

在这个测试中，`app.get("/")` 会通过完整的中间件、路由和错误处理管道分发一个 `GET` 请求，而 `assert_ok()` 则验证状态码是否为 `200`。编写这样的功能测试可以像真实浏览器请求一样，一并检验你的路由、中间件和处理函数。

`laravel::testing::prelude` 导入了 [prelude](prelude.md) 中的所有内容，以及 `Application` 上的测试客户端特征（trait）和用于构建 JSON 载荷及断言的 `json!` 宏。

<a name="unit-and-application-tests"></a>
## 编写测试

将集成测试放在 `tests/` 目录下，并使用 `#[laravel::test]` 注解每个测试函数。测试函数的参数声明了它所需的环境，因此不带参数的测试会作为轻量级单元测试运行，不会启动应用：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
fn titles_become_slugs() {
    assert_eq!("Laravel Is Here!".slug(), "laravel-is-here");
}
```

对于常规的值断言，请使用 Rust 内置的 `assert!`、`assert_eq!` 和 `assert_ne!` 宏：

```rust
assert!(user.is_admin);
assert!(!user.is_suspended);
assert_eq!(invoice.total, 12_000);
assert_ne!(user.email, "other@example.com");
```

`Application` 参数会为测试提供一个全新的独立应用实例，详见[配置测试](#configuring-your-tests)。整个测试都在该应用内部运行，因此你可以直接调用 `crypt::encrypt_string` 或 `laravel::config()` 等函数。如果你只需要使用这些函数，可以将参数命名为 `_app`：

```rust
use laravel::crypt;
use laravel::testing::prelude::*;

#[laravel::test]
fn secrets_can_be_decrypted(_app: Application) -> laravel::Result<()> {
    let payload = crypt::encrypt_string("secret")?;

    assert_eq!(crypt::decrypt_string(&payload)?, "secret");

    Ok(())
}
```

测试可以是 `async` 的并返回 `Result`，以便使用 `?`。每个测试都运行在隔离的服务、时钟和记忆化值环境中，因此并发测试绝不会互相干扰。

<a name="running-tests"></a>
### 运行测试

使用 Cargo 运行测试。如果只想运行部分测试，传入测试名称的一部分即可：

```shell
cargo test

cargo test invitations
```

Cargo 会并行运行测试，`cargo nextest run` 也同样适用。每个测试都在隔离的应用中运行，并且当你启用 [`refresh_database`](#refreshing-the-database) 时会在隔离的数据库中运行，因此测试之间绝不会相互等待。

<a name="configuring-your-tests"></a>
## 配置测试

应用测试会调用定义在 `src/testing.rs` 中的 `app::testing::create`。它使用 `for_testing` 构建应用，这会加载你的 `.env` 文件（Shell 中设置的环境变量优先），将 `APP_ENV` 设为 `testing`，并应用 `src/testing.rs` 中列出的测试覆盖设置：

```rust
use laravel::Application;
use laravel::foundation::ApplicationBuilder;

pub fn create() -> Application {
    configure().create()
}

pub fn configure() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_envs([
            ("APP_ENV", "testing"),
            ("APP_DEBUG", "true"),
            ("BCRYPT_ROUNDS", "4"),
            ("BROADCAST_CONNECTION", "discard"),
            ("CACHE_STORE", "memory"),
            ("FEATURE_STORE", "memory"),
            ("INERTIA_SSR", "false"),
            ("MAIL_MAILER", "log"),
            ("OTEL_SDK_DISABLED", "true"),
            ("QUEUE_CONNECTION", "sync"),
            ("SESSION_DRIVER", "memory"),
            ("SMS_SENDER", "log"),
            ("WORKFLOW_STORE", "memory"),
        ])
        .refresh_database()
}
```

`.env` 中未在 `src/testing.rs` 里覆盖的任何变量（例如 `DATABASE_URL` 或应用自己的 API 密钥）仍照常生效。如果 `.env` 中的某个变量缺失或为空（例如在没有 `.env` 文件的 CI 环境中缺少 `APP_KEY`），`for_testing` 会填入一个新的 `APP_KEY` 以及上述相同的快速内存回退项，确保测试仍能运行。

要为所有测试更改某个变量，请在 `src/testing.rs` 的 `with_envs` 中添加或编辑条目。如果要让 `.env` 中的值生效而不是使用上述覆盖值（例如针对 `.env` 中配置的 Redis 缓存进行测试），请从 `with_envs` 中移除该行。

在 `testing` 环境中，所有任务都会发送到默认队列连接——即使任务自己指定了其他连接，从而确保队列工作在测试期间立即执行。

你也可以在项目根目录创建一个 `.env.testing` 文件。当 `.env.testing` 存在时，`for_testing` 会读取它而不是 `.env`，同时 `src/testing.rs` 中的覆盖设置仍会叠加在其上。

如果只想为部分测试覆盖某个变量，请编写一个从 `app::testing::configure()` 开始、链式调用 `with_env` 或 `with_envs` 并返回 `Application` 的函数，然后在测试属性中指定它：

```rust
use laravel::testing::prelude::*;

fn app_in_euros() -> Application {
    app::testing::configure().with_env("BILLING_CURRENCY", "eur").create()
}

#[laravel::test(app = app_in_euros)]
async fn prices_are_shown_in_euros(app: Application) {
    app.get("/pricing").await.assert_see("€");
}
```

指定了工厂函数的测试即使不接收参数，也仍会在该应用内部运行，因此当测试仅调用 `laravel::config()` 等函数时可以省略参数。

<a name="making-requests"></a>
## 发起请求

在测试中发起 HTTP 请求时，在 `app` 上调用 `get`、`post`、`put`、`patch` 或 `delete` 并 await 该请求，它会返回一个可用于链式调用[断言](#available-assertions)的 `TestResponse`：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn posts_are_listed(app: Application) {
    app.get("/posts").await.assert_ok().assert_see("Posts");
}
```

请求会从 `127.0.0.1` 发往 `APP_URL` 中配置的主机，且测试客户端会自动将其标记为同源请求，使 [CSRF 保护](csrf.md)允许其通过。

<a name="customizing-request-headers"></a>
### 自定义请求头

使用 `header` 为测试请求附加自定义请求头：

```rust
app.get("/users")
    .header("accept", "application/json")
    .header("accept-language", "fr")
    .await
    .assert_ok();
```

要使用 Bearer 令牌认证 API 请求，请调用 `token`，它会设置 `Authorization` 请求头：

```rust
app.get("/api/me").token("my-api-token").await.assert_ok();
```

要模拟来自特定 IP 地址的请求（例如测试[受信任代理](middleware.md#trusting-proxies)或[速率限制](rate-limiting.md#testing)时），请调用 `with_ip`：

```rust
app.post("/login").with_ip([203, 0, 113, 7]).await.assert_redirect();
```

<a name="sending-input"></a>
### 发送输入数据

使用 `form` 像浏览器一样向 Web 和 [Inertia](inertia.md) 路由提交表单字段（因此验证失败会带错误重定向回上一页），或使用 `json` 附带 `Accept: application/json` 请求头向 API 端点发送 JSON 载荷：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_sign_up(app: Application) {
    app.post("/sign-up")
        .form([
            ("name", "Taylor"),
            ("email", "taylor@laravel.com"),
            ("password", "secret123"),
            ("password_confirmation", "secret123"),
        ])
        .await
        .assert_redirect_to("/dashboard");

    app.post("/api/users")
        .json(json!({ "name": "Abigail", "email": "abigail@laravel.com" }))
        .await
        .assert_created();
}
```

要按原样发送原始请求体（例如已签名的 Webhook 载荷），请将 `body` 与设置内容类型的 `header` 结合使用：

```rust
app.post("/webhooks/stripe")
    .header("content-type", "application/json")
    .body(r#"{"type": "invoice.paid"}"#)
    .await
    .assert_ok();
```

<a name="uploading-files"></a>
### 上传文件

要测试文件上传，请向 `attach` 传入一个 [`Attachment`](http-client.md#attaching-files)，它会将请求编码为包含所有 `form` 字段的 multipart 表单。`Attachment::from_path` 会相对于应用根目录读取测试夹具（fixture）文件：

```rust
use laravel::http::client::Attachment;

app.post("/avatar")
    .attach("avatar", Attachment::from_path("tests/fixtures/taylor.png"))
    .form([("name", "Taylor")])
    .await
    .assert_ok();
```

对于在测试期间内联创建的文件，请使用 `Attachment::from_data(bytes, "taylor.png")`。

要在不向代码库提交夹具文件的情况下测试文件大小限制或图片上传，请使用 `Attachment::fake(name, kilobytes)` 或 `Attachment::fake_image(name, width, height)`（它会生成一个有效的 PNG）：

```rust
app.post("/avatar")
    .attach("avatar", Attachment::fake_image("taylor.png", 640, 480))
    .await
    .assert_ok();

app.post("/documents")
    .attach("document", Attachment::fake("report.pdf", 6_000))
    .await
    .assert_invalid(&["document"]);
```

由于 `Attachment::fake` 使用零字节填充文件，检查文件内容的验证规则（如 `image` 或 `mimes`）会拒绝它。

<a name="cookies-and-sessions"></a>
### Cookie 与 Session 会话

每个测试请求都从一个空的 Cookie 容器开始。要将一个响应中的 Cookie（包括 Session 会话 Cookie）带入后续请求，请将第一个响应传给 `with_cookies_from`：

```rust
let first = app.post("/settings/theme").form([("theme", "dark")]).await;

app.get("/settings")
    .with_cookies_from(&first)
    .await
    .assert_see("Dark theme");
```

使用 `with_session` 在请求运行前预置 Session 会话数据，并使用 `assert_session_has` 或 `assert_session_missing` 验证处理函数存储或闪存的内容：

```rust
app.post("/checkout")
    .with_session(json!({ "coupon": "WELCOME10" }))
    .await
    .assert_redirect_to("/orders")
    .assert_session_has("status", "Order placed!")
    .assert_session_missing("coupon");
```

Session 会话键支持点号表示法，例如 `settings.theme`。使用 `assert_session_present` 仅检查某个键是否存在，或使用 `assert_session_where` 通过闭包检查反序列化后的 Session 值：

```rust
app.post("/cart")
    .form([("product", "7")])
    .await
    .assert_session_present("cart")
    .assert_session_where("cart", |cart: Vec<u64>| cart.contains(&7));
```

Session 会话辅助方法仅适用于运行了 Session 中间件的路由（例如 `web` 路由组中的路由）。

要在请求中发送 Cookie，请将其明文值传给 `cookie(name, value)`。Laravel 会自动处理 Cookie 加密，因此无论该路由是否运行了 [`EncryptCookies`](cookies.md)，你的处理函数都能收到该值。在响应上，使用 `assert_cookie` 断言解密后的 Cookie 值，使用 `assert_cookie_expired` 断言已移除的 Cookie，或使用 `assert_cookie_present` 和 `assert_cookie_missing` 断言是否存在：

```rust
app.get("/").cookie("theme", "dark").await.assert_see("dark");

app.post("/theme")
    .form([("theme", "dark")])
    .await
    .assert_cookie("theme", "dark");

app.post("/tour/dismiss").await.assert_cookie_expired("tour");
```

<a name="acting-as-a-user"></a>
### 模拟登录用户

要以已登录用户的身份发送请求，请使用 `acting_as`：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_see_their_dashboard(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    app.get("/dashboard").acting_as(&user).await.assert_ok();

    Ok(())
}
```

要在登录、注册或退出请求后验证认证状态，请使用 `assert_authenticated`、`assert_authenticated_as(&user)` 或 `assert_guest`：

```rust
app.post("/login")
    .form([("email", "taylor@laravel.com"), ("password", "password")])
    .await
    .assert_redirect_to("/dashboard")
    .assert_authenticated_as(&user);

app.post("/login")
    .form([("email", "taylor@laravel.com"), ("password", "wrong")])
    .await
    .assert_guest();
```

<a name="following-redirects"></a>
### 跟随重定向

要测试表单重定向到的目标页面，请调用 `follow_redirects`：

```rust
app.post("/posts")
    .form([("title", "Hello")])
    .follow_redirects()
    .await
    .assert_ok()
    .assert_see("Post created!");
```

测试客户端会使用 `GET` 跟随每次重定向并携带 Cookie，因此 Session 会话及其闪存数据会到达最终页面。当遇到重定向到其他站点（例如支付服务商）时，它会停止并返回该重定向，供你使用 `assert_redirect_to` 检查。

<a name="redirecting-back"></a>
### 重定向回上一页

验证失败的表单会重定向回上一页，并携带验证错误和闪存的输入。使用 `from` 告诉测试客户端请求来自哪个页面，然后使用 `assert_redirect_back_with_errors` 验证重定向：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn sign_ups_need_a_valid_email(app: Application) {
    app.post("/sign-up")
        .from("/sign-up")
        .form([("name", "Taylor"), ("email", "taylor"), ("password", "secret123")])
        .await
        .assert_redirect_back_with_errors(&["email"])
        .assert_session_has_input("email", "taylor")
        .assert_session_missing_input("password");
}
```

`from` 会设置请求的 `Referer` 请求头。`assert_redirect_back` 仅检查重定向，而 `assert_redirect_back_without_errors` 还会检查 Session 会话中没有验证错误。`assert_session_has_input` 检查下一页通过 `request.old` 读取的旧输入，且密码字段绝不会被闪存。

<a name="available-assertions"></a>
## 可用断言

`TestResponse` 上的每个断言都会借用并返回响应本身，因此你可以将多个检查链式组合在一起。除了下面的断言外，还有专门章节介绍 [Cookie 与 Session 会话](#cookies-and-sessions)、[身份认证](#acting-as-a-user)、[JSON](#testing-json-apis)、[Inertia](#testing-inertia-pages)、[视图](#testing-views)、[Head 元数据](#testing-head-metadata)以及[错误](#testing-errors)。

<a name="status-assertions"></a>
### 状态码断言

传入状态码数字或 `StatusCode` 使用 `assert_status`，或调用常见 HTTP 状态的命名辅助方法：

```rust
app.get("/posts").await.assert_ok();
app.post("/api/posts").json(json!({ "title": "Hello" })).await.assert_created();
app.delete("/api/posts/1").await.assert_no_content();
app.get("/missing").await.assert_not_found();
app.get("/custom").await.assert_status(418);
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_status(code)` | 精确的状态码（数字或 `StatusCode`） |
| `assert_ok()`, `assert_created()`, `assert_accepted()`, `assert_no_content()` | `200`、`201`、`202`，或空响应体的 `204` |
| `assert_successful()`, `assert_client_error()`, `assert_server_error()` | 任意 `2xx`、`4xx` 或 `5xx` 状态码 |
| `assert_bad_request()`, `assert_unauthorized()`, `assert_forbidden()`, `assert_not_found()` | `400`、`401`、`403` 或 `404` |
| `assert_unprocessable()`, `assert_too_many_requests()`, `assert_internal_server_error()` | `422`、`429` 或 `500` |

<a name="redirect-assertions"></a>
### 重定向断言

验证重定向响应及其目标 URL 或路由：

```rust
app.post("/posts")
    .form([("title", "Hello")])
    .await
    .assert_redirect_to(route!(posts::index)?);

app.post("/orders")
    .form([("plan", "pro")])
    .await
    .assert_redirect_to(route!(orders::show, &order)?);

app.post("/invitations")
    .form([("email", "abigail@laravel.com")])
    .await
    .assert_redirect_to_signed_route(invitations::accept, &invitation);
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_redirect()`, `assert_found()`, `assert_moved_permanently()` | 任意重定向、`302` 或 `301` |
| `assert_redirect_to(path)`, `assert_redirect_contains(text)` | 重定向到指定路径或 URL，或包含指定文本的 URL |
| `assert_redirect_to_route(handler, params)` | 重定向到指定处理函数的路由 |
| `assert_redirect_to_signed_route(handler, params)` | 重定向到该路由的有效[签名 URL](urls.md#signed-urls) |
| `assert_redirect_back()`, `assert_redirect_back_with_errors(&[..])`, `assert_redirect_back_without_errors()` | 重定向回请求来源的[上一页](#redirecting-back) |

<a name="header-and-download-assertions"></a>
### 响应头与下载断言

检查响应头，或验证响应是否发起了文件下载：

```rust
app.get("/api/posts")
    .await
    .assert_header("x-request-id", "req_123")
    .assert_header_contains("cache-control", "no-store")
    .assert_header_present("etag")
    .assert_header_missing("x-powered-by");

app.get("/invoices/1/download")
    .await
    .assert_ok()
    .assert_download("invoice-1.pdf");
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_header(name, value)`, `assert_header_contains(name, text)` | 响应头的精确值，或其子串 |
| `assert_header_present(name)`, `assert_header_missing(name)` | 响应头存在或不存在 |
| `assert_download(name)` | 响应下载了具有指定文件名的文件 |

<a name="content-assertions"></a>
### 内容断言

对响应体中渲染的文本或原始 HTML 进行断言：

```rust
app.get("/posts")
    .await
    .assert_ok()
    .assert_see("Taylor's Post")
    .assert_dont_see("Draft Post")
    .assert_see_in_order(&["First Post", "Second Post"])
    .assert_see_html("<h1>Posts</h1>");
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_see(text)`, `assert_dont_see(text)` | 响应体包含（或不包含）该文本，同时匹配纯文本和 HTML 转义后的文本 |
| `assert_see_in_order(&[..])` | 响应体按顺序包含每个字符串 |
| `assert_see_html(markup)`, `assert_dont_see_html(markup)` | 响应体原样包含（或不包含）该原始 HTML 标记 |

<a name="validation-assertions"></a>
### 验证断言

检查哪些字段未通过或通过了验证。这些断言同时适用于 JSON `422` 响应和闪存到 Session 会话的 Web 错误：

```rust
app.post("/sign-up")
    .form([("name", "Taylor"), ("email", "not-an-email")])
    .await
    .assert_invalid(&["email", "password"])
    .assert_valid(&["name"])
    .assert_invalid_messages(&[("email", "valid email")]);

app.post("/settings/password")
    .form([("password", "short")])
    .await
    .assert_invalid_in("password", &["password"]);
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_invalid(&[..])`, `assert_valid(&[..])` | 列出的字段存在验证错误，或没有错误 |
| `assert_invalid_messages(&[(field, text)])` | 每个字段的错误消息包含指定文本 |
| `assert_invalid_in(form, &[..])` | 列出的字段在[命名表单](validation.md#pages-with-several-forms)中存在错误 |

<a name="inspecting-responses-directly"></a>
### 直接检查响应

对于超出上述辅助方法的自定义断言，请使用 `status()`、`header(name)`、`cookie(name)`、`text()` 和 `json()` 直接检查响应。由于每个断言都会借用响应，如果你还想复用其 Cookie 或在调试时打印响应体，请将其绑定到变量：

```rust
let response = app.get("/posts").await;

response.assert_ok().assert_see("Posts");

println!("{}", response.text());
```

除非向 `cargo test` 传入 `-- --nocapture`，否则 Cargo 会抑制通过测试的输出。

<a name="testing-json-apis"></a>
## 测试 JSON API

`assert_json` 从响应 JSON 的根部开始执行部分匹配。只需镜像你关心的字段结构，Laravel 会忽略对象上的任何额外键（如 `id`、`email` 或 `meta`）以及数组末尾的额外条目。数组元素从索引 `0` 开始按顺序比较。

例如，如果 `/api/users` 返回：

```json
{
    "data": [
        { "id": 1, "name": "Taylor", "email": "taylor@laravel.com" },
        { "id": 2, "name": "Abigail", "email": "abigail@laravel.com" }
    ],
    "meta": { "total": 2 }
}
```

你只需指定想要验证的键即可：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_are_listed(app: Application) {
    app.get("/api/users")
        .await
        .assert_ok()
        .assert_json(json!({
            "data": [
                { "name": "Taylor" },
                { "name": "Abigail" },
            ],
        }));
}
```

当断言失败时，失败消息会直接指向第一个不匹配的路径，例如 `data.1.name`。

要使用点号表示法断言单个值，请调用 `assert_json_path`；要检查数组长度，请使用 `assert_json_count` 或 `assert_json_count_at`：

```rust
app.get("/api/users")
    .await
    .assert_json_path("data.0.name", "Taylor")
    .assert_json_count_at("data", 2);
```

要使用自定义逻辑检查反序列化后的值，请向 `assert_json_path_where` 传入类型化闭包；或使用 `assert_json_missing_path` 验证某个键不存在：

```rust
app.get("/api/users")
    .await
    .assert_json_path_where("meta.total", |total: u64| total >= 2)
    .assert_json_missing_path("data.0.password");
```

当你想完整匹配整个 JSON 载荷且不允许额外键或元素时，请使用 `assert_exact_json`，或使用 `assert_similar_json` 忽略数组顺序。

`assert_json` 从响应根部开始匹配，而 `assert_json_fragment` 验证某个 JSON 对象出现在载荷中的任意位置（例如数组中的某一项），`assert_json_missing` 则验证它不出现在任何位置：

```rust
app.get("/api/users")
    .await
    .assert_json_fragment(json!({ "name": "Taylor", "role": "admin" }))
    .assert_json_missing(json!({ "name": "Jess" }));
```

要在不固定具体值的情况下验证 JSON 载荷的键和嵌套结构，请使用 `assert_json_structure`。数组列出必需的键，对象将键映射到嵌套结构，`"*"` 用于验证数组中的每一项：

```rust
app.get("/api/users")
    .await
    .assert_json_structure(json!({
        "data": { "*": ["id", "name", { "team": ["id", "name"] }] },
        "meta": ["total"],
    }));
```

如果意外的额外键也应导致测试失败，请使用 `assert_exact_json_structure`。

<a name="fluent-json-assertions"></a>
### 流式 JSON 断言

API 响应可能会意外开始暴露非预期的字段，例如添加到模型上的敏感属性。`assert_json_matches` 会向你的闭包传入一个流式断言构建器，除非你使用 `etc()` 显式选择退出，否则只要响应中有任何键未被检查就会导致失败：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_are_shown_without_their_password(app: Application) {
    app.get("/api/users/1").await.assert_json_matches(|json| {
        json.equals("id", 1)
            .equals("name", "Taylor")
            .missing("password")
            .scope("team", |team| team.has("id").etc())
    });
}
```

使用 `scope` 聚焦到嵌套对象或数组中（闭包内的路径相对于该路径），使用 `first` 检查数组的第一个元素，使用 `each` 对每个元素进行断言，并使用 `etc()` 允许其余未检查的键：

```rust
app.get("/api/users").await.assert_json_matches(|json| {
    json.has_count("data", 2)
        .first("data", |user| user.equals("name", "Taylor").etc())
        .each("data", |user| user.satisfies("id", |id: u64| id > 0).missing("password").etc())
        .etc()
});
```

| 方法 | 断言内容 |
| --- | --- |
| `has(path)`, `has_any(&[..])`, `missing(path)` | 路径有值、指定路径之一有值，或没有值 |
| `equals(path, value)` | 路径处的值 |
| `satisfies(path, check)` | 路径处的值按闭包参数类型读取后通过你的检查 |
| `contains(path, item)` | 列表项或对象值完全等于 `item` |
| `has_count(path, n)`, `has_count_in(path, range)` | 列表或对象包含的条目数量 |
| `scope(path, ..)`, `first(path, ..)`, `each(path, ..)` | 在闭包中检查路径处的值、列表第一项或每一项 |
| `etc()` | 无操作：允许闭包未断言的其他键存在 |

<a name="testing-inertia-pages"></a>
## 测试 Inertia 页面

要测试 [Inertia](inertia.md) 页面，请调用 `assert_inertia`，然后对页面的组件和 props 进行断言：

```rust
app.get("/users/1")
    .await
    .assert_inertia()
    .component("Users/Show")
    .has("user")
    .equals("user.name", "Taylor")
    .missing("user.password");
```

有关完整的 Inertia 页面断言列表和局部重载测试，请参阅 Inertia 指南中的[测试页面](inertia.md#testing-pages)。

<a name="testing-views"></a>
## 测试视图

渲染了[视图](views.md)的响应会记录视图名称和传给它的模板数据：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_user_list_shows_each_user(app: Application) -> laravel::Result<()> {
    create!(User { name: "Taylor", email: "taylor@laravel.com", password: "password" }).await?;

    app.get("/users")
        .await
        .assert_view_is("users.index")
        .assert_view_has("users.0.name", "Taylor");

    Ok(())
}
```

<a name="testing-head-metadata"></a>
## 测试 Head 元数据

`assert_head` 读取响应的 [Head 元数据](head.md)，无论是 HTML 页面还是 Inertia 页面均适用：

```rust
app.get("/posts/1")
    .await
    .assert_head()
    .title("Hello World · Laravel")
    .meta("og:title", "Hello World · Laravel")
    .missing("robots");
```

有关完整的 `<head>` 断言列表，请参阅 Head 元数据指南中的[测试 Head](head.md#testing-the-head)。

<a name="testing-errors"></a>
## 测试错误

为[错误](errors.md)渲染的响应会保留原始错误，因此你可以直接针对错误类型进行断言，而无需匹配 HTML 输出。例如，假设你的结账处理函数以自定义的 `PaymentFailed` 错误失败。`assert_error` 检查错误类型，而 `assert_error_where` 还会检查其字段：

```rust
app.post("/checkout").await.assert_payment_required().assert_error::<PaymentFailed>();

app.post("/checkout")
    .await
    .assert_error_where(|error: &PaymentFailed| error.reason == "insufficient funds");
```

`assert_reported::<E>()` 验证类型为 `E` 的错误已被[报告](errors.md#failures-and-expected-outcomes)（无论是因为它导致请求失败，还是因为传给了 [`laravel::report`](errors.md#reporting-and-carrying-on)）。使用 `assert_not_reported::<E>()` 验证未报告过类型为 `E` 的错误，使用 `assert_nothing_reported()` 断言完全没有报告过任何错误。

<a name="testing-the-database"></a>
## 测试数据库

创建用户或下单的测试需要一个与其他测试隔离的已迁移数据库。Laravel 会为每个测试分配独立的数据库副本，并在测试结束时自动回滚所有写入。

<a name="refreshing-the-database"></a>
### 刷新数据库

要为每个测试提供基于你的[迁移](migrations.md)构建的干净数据库，请在 `src/testing.rs` 中调用 `refresh_database`（新建应用默认已包含它）。它会从 `.env` 或 `.env.testing` 文件读取 `DATABASE_URL`，或者你也可以在 `src/testing.rs` 中将其指向单独的测试数据库：

```rust
use laravel::foundation::ApplicationBuilder;

pub fn configure() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_env("DATABASE_URL", "postgres://postgres@127.0.0.1/laravel_test")
        .refresh_database()
}
```

每个测试会借用该数据库的一个带编号副本（例如 `laravel_test_1`），其他运行中的测试不会使用它，因此测试可以并行运行。Laravel 会在 PostgreSQL 和 MySQL 上创建这些副本，因此数据库用户需要拥有创建数据库的权限。

这些副本会在多次测试运行之间保留，因此你的测试无需每次都等待迁移执行。当你修改应用代码（包括迁移或架构文件）时，Laravel 会重建这些副本；仅修改测试代码不会触发重建。如果因为编辑了迁移读取的文件等原因需要强制重建副本，请在运行测试前 touch 一个源文件：

```shell
touch src/app.rs && cargo test
```

每个测试都在一个永不提交的事务中运行，因此其更改会在测试结束时消失。请记住以下差异：

- 自增 ID 会在测试之间继续递增，因为回滚不会重置它们。请断言应用返回的 ID，而不要使用诸如 `1` 的固定 ID。
- 请在迁移中创建表，不要在测试中创建。在 MySQL 上，诸如 `CREATE TABLE` 之类的语句会提交当前事务。
- 测试写入的行对其他进程（例如你自己启动的队列工作进程）不可见。

如果你的应用有数百个迁移，重建副本可能会耗时较长。要加快构建速度，请将迁移[压缩（squash）](migrations.md#squashing-migrations)到一个架构文件中。Laravel 会将该文件加载到每个副本中，然后仅运行你此后新增的迁移。

要为测试提供所需的行，请使用 [`create!`](models.md#creating-models)（如[模拟登录用户](#acting-as-a-user)中所示）或使用[模型工厂](factories.md)创建它们。

<a name="seeding-the-database"></a>
### 填充数据库

如果测试只需要一两条记录，请优先使用[模型工厂](factories.md)而非数据填充器，以便每个测试都能清晰展示其依赖的数据：

```rust
let user = User::factory().create().await?;

let posts = Post::factory()
    .for_(Post::user, &user)
    .count(3)
    .create()
    .await?;
```

当测试需要较大规模的夹具数据时，请使用你的某个[数据填充器](seeding.md)调用 `seed`。它在测试的事务中运行，因此其数据行会在测试结束时消失：

```rust
use app::seeders;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_archive_lists_every_post(app: Application) -> laravel::Result<()> {
    app.seed(seeders::posts).await;

    app.get("/archive").await.assert_ok().assert_see("Archive");

    Ok(())
}
```

当大多数测试都需要相同的行（例如角色数据）时，请改为只为每个测试数据库填充一次。在 `src/testing.rs` 中调用 `seed_once`：

```rust
pub fn configure() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .refresh_database()
        .seed_once(crate::seeders::roles)
}
```

该填充器会在迁移完成后为测试数据库的每个副本运行一次。每个测试只会回滚自己的更改，因此所有测试都会从已填充的行开始，包括统计或列出行的测试。与迁移一样，当你修改应用代码时，填充器会再次运行。

测试仍然可以调用 `seed` 来添加额外的数据行。对于该副本已经运行过的填充器不会再次运行，因此填充 `users`（内部会调用 `roles`）的测试不会重复创建角色。

要在测试应用的每个测试前运行一个填充器且不在测试间保留其数据行，请在构建器上调用 `seed`：

```rust
fn app_with_posts() -> Application {
    app::testing::configure().seed(app::seeders::posts).create()
}

#[laravel::test(app = app_with_posts)]
async fn the_archive_paginates(app: Application) {
    app.get("/archive?page=2").await.assert_ok();
}
```

`seed` 和 `seed_once` 都要求在测试应用上启用 [`refresh_database`](#refreshing-the-database)。由于 `refresh_database` 会针对隔离的数据库副本运行每个测试并自动回滚更改，这一要求可以防止测试填充器意外将夹具数据写入共享或本地开发数据库。

<a name="database-assertions"></a>
### 数据库断言

要检查应用写入了什么，请使用 `assert_database_has` 及其他数据库断言。每个断言都会在你 await 它时读取数据表：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn cancelling_an_import_fails_it(app: Application) {
    app.post("/imports/7/cancel").await.assert_redirect();

    app.assert_database_has("imports", json!({ "id": 7, "status": "failed" })).await;
    app.assert_database_missing("imports", json!({ "id": 7, "failed_at": null })).await;
    app.assert_database_empty("import_chunks").await;
}
```

| 断言 | 断言内容 |
| --- | --- |
| `assert_database_has(table, columns)` | 存在包含所有给定列值的行 |
| `assert_database_missing(table, columns)` | 不存在包含所有给定列值的行 |
| `assert_database_count(table, count)` | 表中恰好有 `count` 行 |
| `assert_database_empty(table)` | 表中没有任何行 |
| `assert_model_exists(&model)` | 模型的表中存在具有该模型主键的行 |
| `assert_model_missing(&model)` | 模型的表中不存在具有该模型主键的行 |

`null` 匹配 SQL NULL，数字和布尔值则按数据库的存储方式进行匹配。日期和时间请按数据库自身的文本格式编写：PostgreSQL 将 `timestamptz` 写为 `2026-10-23 12:00:00+00`，MySQL 将 `DATETIME` 写为 `2026-10-23 12:00:00`。当 `assert_database_has` 失败时，它会按该格式显示最接近的行。

要读取默认连接之外的连接，请使用 `connection` 指定它，例如 `app.assert_database_count("audits", 1).connection("reporting").await`。

你也可以在测试中直接查询模型，并使用 `assert_eq!` 和 `assert!` 等标准断言检查其字段，这在验证枚举、日期或计算值时通常更清晰：

```rust
let import = Import::find_or_fail(import.id).await?;

assert_eq!(import.status, "failed");
assert!(import.failed_at.is_some());
```

<a name="fakes"></a>
## 模拟对象（Fakes）

Laravel 提供了内置的模拟对象（Fakes），用于拦截调用并记录它们以供断言，而无需在测试中请求外部 API、发送真实邮件或运行外部进程。每个 `fake()` 函数都会返回一个在被丢弃前一直保持激活状态的守卫句柄，因此请将其绑定到变量（例如 `let mail = mail::fake();`），而不要使用 `let _ = ...` 丢弃它。

请参阅各子系统的测试指南了解其模拟和断言 API：

- [广播](broadcasting.md#testing)（`broadcast::fake`）
- [事件](events.md#testing-events)（`event::fake`）
- [功能开关](feature-flags.md#testing)（`feature::fake`）
- [文件存储](filesystem.md#testing)（`storage::fake`）
- [HTTP 客户端](http-client.md#testing)（`client::fake`）
- [邮件](mail.md#testing)（`mail::fake`）
- [通知](notifications.md#testing)（`notification::fake`）
- [进程](processes.md#testing)（`process::fake`）
- [队列](queues.md#testing)（`queue::fake`）
- [短信](sms.md#testing)（`sms::fake`）

<a name="swapping-services"></a>
## 替换服务

要测试与外部系统（例如支付网关）交互的代码，请在容器中将真实的[服务](container.md)替换为模拟实现。例如，假设你的结账处理函数注入了一个 `Stripe` 服务：

```rust
use app::services::Stripe;
use laravel::prelude::*;

pub async fn store(stripe: Inject<Stripe>) -> laravel::Result<Redirect> {
    stripe.charge(2_000).await?;

    Ok(Redirect::to("/orders"))
}
```

你可以为 `Stripe` 提供一个 `fake` 构造函数，将扣款记录在内存中而不是调用 Stripe API：

```rust
// src/services/stripe.rs
use std::sync::Mutex;

pub struct Stripe {
    mode: Mode,
}

enum Mode {
    Live { api_key: String },
    Fake(Mutex<Vec<u64>>),
}

impl Stripe {
    pub fn fake() -> Self {
        Self { mode: Mode::Fake(Mutex::default()) }
    }

    pub async fn charge(&self, cents: u64) -> laravel::Result<()> {
        match &self.mode {
            Mode::Live { api_key } => {
                // Send the charge request to Stripe...
                Ok(())
            }
            Mode::Fake(charges) => {
                charges.lock().unwrap().push(cents);
                Ok(())
            }
        }
    }

    pub fn assert_charged(&self, cents: u64) {
        let Mode::Fake(charges) = &self.mode else {
            panic!("Stripe is not faked");
        };

        assert!(charges.lock().unwrap().contains(&cents));
    }
}
```

在测试中，`app.swap` 会替换容器中的服务，并返回一个用于断言的 `Arc<Stripe>` 句柄：

```rust
use app::services::Stripe;
use laravel::testing::prelude::*;

#[laravel::test]
async fn checkout_charges_the_customer(app: Application) {
    let stripe = app.swap(Stripe::fake());

    app.post("/checkout").await.assert_redirect();

    stripe.assert_charged(2_000);
}
```

请务必在发送任何会解析该服务的请求之前替换它。

当你的处理函数接收[特征契约（trait contract）](container.md#trait-contracts)（例如 `Inject<dyn Geocoder>`）时，你的模拟实现可以是一个实现了该特征的小结构体。保留你自己的 `Arc` 用于断言，并使用 `swap_as` 将其替换进去。下面这个模拟地理编码器返回固定坐标并记录每次查询的地址，使测试绝不会调用真实的地理编码服务：

```rust
use std::sync::{Arc, Mutex};

use app::services::geocoder::{Coordinates, Geocoder};
use async_trait::async_trait;
use laravel::testing::prelude::*;

#[derive(Default)]
struct FakeGeocoder {
    addresses: Mutex<Vec<String>>,
}

#[async_trait]
impl Geocoder for FakeGeocoder {
    async fn locate(&self, address: &str) -> laravel::Result<Coordinates> {
        self.addresses.lock().unwrap().push(address.to_owned());

        Ok(Coordinates { latitude: 41.8781, longitude: -87.6298 })
    }
}

#[laravel::test]
async fn stores_are_found_near_the_address(app: Application) {
    let geocoder = Arc::new(FakeGeocoder::default());

    app.swap_as(Arc::clone(&geocoder) as Arc<dyn Geocoder>);

    app.get("/stores?address=Chicago").await.assert_ok();

    assert_eq!(*geocoder.addresses.lock().unwrap(), ["Chicago"]);
}
```

<a name="time-travel"></a>
## 时间旅行

要测试依赖时间的行为（例如邀请过期），请推进应用的时钟，而不要休眠等待。例如，假设邀请链接在 24 小时后过期：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn invitations_expire_after_a_day(app: Application) {
    let invitation = app.post("/invitations").await;

    let link = invitation.json()["link"].as_str().unwrap().to_owned();

    app.travel(25.hours());

    app.get(&link).await.assert_forbidden();
}
```

`travel` 接受任意单位的时间跨度，例如 `25.hours()` 或 `1.month()`。时间旅行之后，应用的时间将保持静止，直到你调用 `travel_back`。你还可以调用以下方法：

- `travel_to(time)` 跳转到指定时间，例如 `ZonedDateTime` 或 `Timestamp`。
- `freeze_time()` 将时间冻结在当前时刻。
- `freeze_second()` 将时间冻结在当前秒的起始时刻，使测试中比较的时间与数据库精确到秒存储的时间完全匹配。
- `travel_back()` 返回当前真实时间。

每个测试应用都维护一个隔离的时钟，因此并发测试绝不会互相偏移时间。请使用 [`laravel::now()`](time.md#the-current-time) 而非 `ZonedDateTime::now()` 或 `SystemTime::now()` 来读取当前时间，以便测试能够控制它。

<a name="testing-without-requests"></a>
## 不通过请求进行测试

有些代码直接调用比通过 HTTP 请求更容易测试。由于接收 `Application` 的测试在应用上下文内运行，你可以直接调用自己的函数并使用 `app.resolve::<T>()` 解析[服务](container.md)，它会返回与处理函数收到的相同实例。例如，假设你的应用注册了一个带有 `count` 方法的 `Cart` 服务：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_cart_starts_empty(app: Application) {
    let cart = app.resolve::<Cart>().await;

    assert_eq!(cart.count(), 0);
}
```

<a name="testing-console-commands"></a>
## 测试控制台命令

调用 `app.command(...)` 执行[控制台命令](console.md)、捕获其输出，并对退出状态和输出流进行断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn newsletters_can_be_sent(app: Application) {
    app.command("newsletter:send --queue=high")
        .await
        .assert_successful()
        .assert_error_output_contains("Sent.");
}
```

诸如 `console.success` 之类的状态消息写入 stderr，因此请使用 `assert_error_output_contains` 进行验证。stdout 输出（来自 `line` 和表格）则使用 `assert_output_contains` 进行验证。你还可以使用 `assert_output_missing`、`assert_error_output_missing` 和 `assert_no_output` 断言不存在特定输出。

要模拟交互式用户输入，请在 await 命令前链式调用 `expects_question`、`expects_confirmation` 或其他 `expects_` 辅助方法。要了解更多，请参阅控制台指南中的[测试命令](console.md#testing-commands)。
