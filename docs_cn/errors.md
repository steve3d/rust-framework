# 错误处理

- [简介](#introduction)
- [调试模式](#debug-mode)
- [返回错误](#returning-errors)
    - [定义自定义错误](#defining-your-own-errors)
    - [自带状态码的错误](#errors-with-their-own-status)
    - [添加错误上下文](#adding-context)
- [HTTP 错误](#http-errors)
    - [按条件中止请求](#aborting-when-a-condition-holds)
    - [响应头](#headers)
- [无效输入](#invalid-input)
- [服务端故障与预期结果](#failures-and-expected-outcomes)
    - [上报错误并继续执行](#reporting-and-carrying-on)
    - [Panics](#panics)
- [错误页面](#error-pages)
- [自定义错误处理器](#customizing-the-error-handler)
    - [上报错误](#reporting-errors)
    - [按类型忽略错误](#ignoring-errors-by-type)
    - [渲染错误](#rendering-errors)
    - [统一调整所有错误响应](#adjusting-every-error-response)
    - [避免敏感输入进入旧输入闪存](#keeping-input-out-of-old-input)
    - [来自扩展包的错误](#errors-from-packages)
    - [检查错误详情](#inspecting-errors)
- [测试错误处理](#testing-errors)

<a name="introduction"></a>
## 简介

当你创建一个新的 Laravel 项目时，错误处理就已经为你配置好了。每当处理器返回错误时（例如请求的资源不存在或数据库查询失败），Laravel 都会将其转换为 HTTP 响应：为 API 客户端返回 JSON，为浏览器渲染错误页面。如果该错误属于服务端[故障](#failures-and-expected-outcomes)，Laravel 还会自动将其记录到日志中，方便你排查问题。

当你需要自定义应用上报或渲染错误的方式时，可以在 `src/app.rs` 中通过 `with_errors` 配置错误处理器。

<a name="debug-mode"></a>
## 调试模式

`APP_DEBUG` 环境变量控制着发生服务端故障时 Laravel 向外界暴露多少细节。当 `APP_DEBUG=true` 时，浏览器会收到一个详细的调试页面，展示错误信息、发生位置、原因链以及传入的请求数据；JSON 响应则会包含错误的类型、文件名和行号。

当 `APP_DEBUG=false` 时，Laravel 会将故障消息替换为 `"Server Error"`，确保写给日志的内部消息不会泄露给最终用户。唯一的例外是通过 `abort_with` 主动抛给客户端看的故障，例如 `laravel::abort_with(503, "We're upgrading. Back in a minute.")`，JSON 响应会保留该消息。

新建的应用会在 `.env` 中为本地开发开启调试模式：

```ini
APP_DEBUG=true
```

> [!WARNING]
> 在生产环境中请务必将 `APP_DEBUG` 设为 `false`。调试页面会向用户暴露堆栈跟踪、请求数据以及内部错误消息。

<a name="returning-errors"></a>
## 返回错误

可能会失败的处理器和中间件应返回 `laravel::Result`。使用 `?` 运算符时，任何实现了 `std::error::Error` 的类型以及库返回的 `anyhow::Error` 都会自动转换为 `laravel::Error`。除非错误本身指定了状态码，否则 Laravel 默认返回 `500 Internal Server Error`：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<User>> {
    let user = User::find_or_fail(id).await?;

    Ok(Json(user))
}
```

如果数据库查询失败，`find_or_fail` 会返回 `500` 错误；如果没有找到匹配该 ID 的用户，则会返回 `404`，因为 `ModelNotFound` 自带了[`404` 状态码](#errors-with-their-own-status)。

如果你想在不定义自定义错误类型的情况下临时返回一个错误，可以使用 `laravel::Error::msg` 根据消息构造错误：

```rust
pub fn header_row(contents: &str) -> laravel::Result<&str> {
    let Some(header) = contents.lines().next() else {
        return Err(laravel::Error::msg("the import file has no header row"));
    };

    Ok(header)
}
```

Laravel 会将该错误视为 `500` [故障](#failures-and-expected-outcomes)，在记录消息的同时，非调试模式下仅向用户展示 `"Server Error"`。如果你确实希望将该消息返回给客户端，请使用 `laravel::abort_with(500, message)`。

<a name="defining-your-own-errors"></a>
### 定义自定义错误

任何实现了 `std::error::Error` 的结构体或枚举都可以作为错误类型。新应用默认引入了 [thiserror](https://docs.rs/thiserror) crate 来帮你派生实现。`#[error("...")]` 属性用于定义错误消息，并支持按字段名或位置插值：

```rust
#[derive(Debug, thiserror::Error)]
pub enum PaymentError {
    #[error("The card was declined: {reason}")]
    Declined { reason: String },

    #[error("The amount {0} is below the minimum")]
    BelowMinimum(u64),

    #[error("The receipt couldn't be saved")]
    Receipt(#[from] std::io::Error),
}
```

添加 `#[from]` 后，`?` 会自动将内部错误转换为对应的枚举变体，例如 `std::io::Error` 会转为 `PaymentError::Receipt` 并保留原始 `io::Error` 作为其原因（cause）：

```rust
pub fn save_receipt(path: &str, contents: &str) -> Result<(), PaymentError> {
    std::fs::write(path, contents)?;

    Ok(())
}
```

<a name="errors-with-their-own-status"></a>
### 自带状态码的错误

若要为错误类型关联 HTTP 状态码（例如为重复预订关联 `409 Conflict`），请派生 `Status` 并添加 `#[status(..)]`。随后在处理器中通过 `?` 返回该错误时，就会自动以该状态码响应：

```rust
use laravel::errors::Status;

#[derive(Debug, thiserror::Error, Status)]
#[error("This time slot is already booked")]
#[status(409)]
pub struct BookingConflict;
```

在枚举类型上，你可以为每个变体分别指定状态码。未标注 `#[status(..)]` 的变体默认为 `500`：

```rust
use laravel::errors::Status;

#[derive(Debug, thiserror::Error, Status)]
pub enum PaymentError {
    #[error("The card was declined: {reason}")]
    #[status(402)]
    Declined { reason: String },

    #[error("The amount {0} is below the minimum")]
    #[status(422)]
    BelowMinimum(u64),

    #[error("The receipt couldn't be saved")]
    Receipt(#[from] std::io::Error),
}
```

状态码既可以是数字（如 `402`），也可以是 `StatusCode` 常量（如 `StatusCode::PAYMENT_REQUIRED`）。

对于定义在其他 crate 中的错误类型，你无法直接为其派生 `Status`。此时可以在 `src/app.rs` 的 `with_errors` 中为其映射状态码；在此处映射也会覆盖通过派生定义的状态码（例如来自扩展包的错误）：

```rust
use laravel::prelude::*;

Application::configure()
    .with_errors(|errors, _| {
        errors.status::<laravel::db::sqlx::Error>(503);
    })
```

如果只想在返回错误的某处临时指定状态码，可以用 `laravel::Error::new` 包装该错误：

```rust
return Err(laravel::Error::new(409, BookingConflict));
```

<a name="adding-context"></a>
### 添加错误上下文

底层的错误信息（如 `"No such file or directory"`）很少能说明问题发生时应用正在执行什么业务。为了在日志中附加业务上下文，可以对任意 `Result` 调用 `context` 或 `with_context`。[预导入（prelude）](prelude.md)中已包含 `ErrorContext` trait：

```rust
use laravel::prelude::*;

let license = tokio::fs::read_to_string("license.txt")
    .await
    .context("the license can't be read")?;

let post = Post::find_or_fail(id)
    .await
    .with_context(|| format!("the post `{id}` can't be loaded"))?;
```

你添加的上下文会成为外层错误消息，原始错误则作为其原因保留，因此日志中会显示 ``the post `42` can't be loaded: no such table: posts``。同时错误仍保留原有的类型、调用位置和状态码——带有上下文的 `404` 依然是 `404`，JSON 日志也会继续记录底层真实的错误类型，而不是 `anyhow::Error`。

错误上下文是写给开发者看的，而不是给最终用户看的。Laravel 会记录并上报这些上下文，并在[调试页面](#debug-mode)展示，但在常规响应中会将其省略，因此你可以放心地在其中包含 ID 或租户名称。带有上下文的 `404` 依然只返回 `"Not Found"`。若要自定义向用户展示的提示信息，请自定义你的[错误页面](#error-pages)。

<a name="http-errors"></a>
## HTTP 错误

有时处理器需要立即中止并直接返回某个 HTTP 状态码，例如 `404 Not Found` 或 `403 Forbidden`。`abort!` 宏会使用你提供的状态码和可选消息立即从处理器返回。例如，如果你的 `User` 模型有 `banned` 字段，下面这个处理器会隐藏被封禁用户的资料页：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<User>> {
    let user = User::find_or_fail(id).await?;

    if user.banned {
        laravel::abort!(404);
    }

    Ok(Json(user))
}
```

状态码可以是数字或 `StatusCode`，可选消息支持 `format!` 格式化参数：

```rust
laravel::abort!(StatusCode::FORBIDDEN);

laravel::abort!(409, "The name `{}` is taken.", user.name);
```

若要将 `Option::None` 直接转换为 HTTP 错误，请调用 `or_abort`。[预导入](prelude.md)中已包含 `OrAbort` trait：

```rust
let user = User::find(id).await?.or_abort(404)?;
```

<a name="aborting-when-a-condition-holds"></a>
### 按条件中止请求

你可以使用 `abort_if`（条件为 `true` 时中止）和 `abort_unless`（条件为 `false` 时中止）按条件中止请求。例如，若 `Post` 模型包含 `user_id` 字段，下面这个处理器只允许文章作者本人进行编辑：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::{Post, User};

pub async fn edit(
    user: Authenticated<User>,
    Params(id): Params<i64>,
) -> laravel::Result<View> {
    let post = Post::find_or_fail(id).await?;

    laravel::abort_if(post.user_id != user.id, 403)?;

    Ok(view("posts.edit", data! { post }))
}
```

如果需要在多个处理器之间复用权限校验逻辑，使用[授权策略（Policy）](authorization.md)通常会比在每个处理器里重复写条件判断更清晰。

<a name="headers"></a>
### 响应头

任何错误都可以附带响应头，例如在 `429 Too Many Requests` 响应中加上 `Retry-After`；无论是渲染为 JSON 还是 HTML，Laravel 都会包含这些响应头。`abort` 和 `abort_with` 函数会构建一个 `Error` 而不立即返回，方便你在返回前附加响应头：

```rust
return Err(laravel::abort(429).with_header("retry-after", "60"));
```

<a name="invalid-input"></a>
## 无效输入

验证规则会在处理器运行前拦截绝大多数无效输入。当处理器在业务逻辑中发现规则无法表达的问题（例如某个邮箱地址已被邀请过）时，可以使用 `invalid!` 宏返回一个带有各字段错误信息的 `InvalidInput` 错误：

```rust
use laravel::validation::invalid;

invalid!(email => "That email is already invited.");
```

Laravel 会将 `InvalidInput` 视为[验证失败](validation.md#adding-errors-after-validation)。对于浏览器表单提交，Laravel 会重定向回原表单并附带错误信息与旧输入；对于 API 请求，则返回 `422 Unprocessable Content` 状态码以及列出各字段错误的 JSON 响应体：

```json
{
    "message": "That email is already invited.",
    "errors": {
        "email": ["That email is already invited."]
    }
}
```

有关定义验证规则和返回验证错误的更多信息，请参阅[表单验证指南](validation.md)。

<a name="failures-and-expected-outcomes"></a>
## 服务端故障与预期结果

Laravel 会根据错误对应的 HTTP 状态码采取不同的处理方式：

- **服务端故障（Failures）**：对应 `5xx` 服务端状态码，如 `500` 或 `503`。Laravel 会将其记录到日志并传递给你的[错误上报器](#reporting-errors)，除非错误是通过 `abort_with` 主动抛出的，否则会向用户隐藏内部错误消息。
- **预期结果（Expected outcomes）**：对应任何非 `5xx` 状态码，通常是 `4xx` 客户端状态码（如 `404`、`403` 或 `422`）。Laravel 不会上报这类错误。JSON 响应会包含错误消息，而 HTML 错误页面则会显示对应的状态信息。

<a name="reporting-and-carrying-on"></a>
### 上报错误并继续执行

有时某个非核心步骤失败并不应该中断整个请求。例如，即使推荐服务暂时宕机，商品详情页依然可以正常渲染，只是你希望获知推荐服务出了问题。此时可以调用 `laravel::report` 记录并上报该错误，然后让处理器继续执行。

下面这个处理器使用 [HTTP 客户端](http-client.md)获取推荐商品；如果请求失败，它会先上报错误，再以空列表继续渲染页面：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<View> {
    let product = Product::find_or_fail(id).await?;

    let recommendations = client::get(format!(
        "https://recommendations.example.com/products/{id}",
    ))
        .ensure_successful()
        .await
        .and_then(|response| response.json::<Vec<serde_json::Value>>())
        .unwrap_or_else(|error| {
            laravel::report(error);

            Vec::new()
        });

    Ok(view("products.show", data! { product, recommendations }))
}
```

`laravel::report` 会连同当前请求的[上下文](logging.md#adding-context)一起记录错误并交给上报器处理。它会自动跳过预期结果，因此 `laravel::report(laravel::abort(404))` 不会产生任何效果。

<a name="panics"></a>
### Panics

如果处理器发生了 panic，Laravel 会捕获该 panic，在[日志](logging.md#errors-and-panics)中记录发生 panic 的文件与行号，并向客户端返回 `500` 响应，同时应用会继续正常服务其他请求。即便如此，对于可预见的失败情况仍应返回 `Result` 错误，仅将 panic 留给真正的程序 Bug。

<a name="error-pages"></a>
## 错误页面

[期望接收 JSON](requests.md#content-negotiation) 的请求，以及所有发往 `api` 路由组的请求，都会收到 JSON 格式的错误响应（例如 `{ "message": "Not Found" }`）。其他所有请求则会收到 HTML 错误页面。

在 JSON 响应中，`"message"` 字段取自设置该状态码的错误——无论是传给 `abort!` 或 `abort_with` 的消息，还是在[派生了 `Status`](#errors-with-their-own-status) 的错误类型上通过 `#[error("...")]` 定义的消息：

```rust
laravel::abort!(404, "That post doesn't exist.");
```

例如，返回 `BookingConflict`（`409`）会输出 `"This time slot is already booked"`，即使你额外附加了内部上下文也是如此。查询不到模型时会返回 `ModelNotFound` 提供的消息（包含模型名与主键）；而服务端故障则会返回 `"Server Error"`，除非开启了调试模式或使用了 `abort_with`。

无论是否开启调试模式，HTML 错误页面都会显示状态码及原因短语，如 `"404 Not Found"` 或 `"419 Page Expired"`。唯有 `403` 页面会改为显示错误自身的消息，以便[授权策略的拒绝原因](authorization.md#denying-with-a-message)能够向用户说明为何无权访问。开启调试模式时，服务端故障会改由调试页面渲染。

若要自定义错误页面，只需按状态码创建对应的[视图](views.md)，例如 `resources/views/errors/404.html`。你还可以创建 `errors/4xx.html` 和 `errors/5xx.html` 作为兜底视图，用于处理没有专属视图的状态码。每个视图都会收到 `status` 和 `message` 变量：

```html
{% extends "layouts.app" %}

{% block content %}
    <h1>{{ status }}</h1>
    <p>{{ message }}</p>
{% endblock %}
```

如果你的应用使用了 [Inertia](inertia.md)，也可以改用前端页面组件来渲染错误。只需在 `HandleInertiaRequests` 中间件的 `error_page` 方法中返回组件名称即可。该组件会收到一个包含 `status` 和 `message` 的 `error` 属性以及你的所有共享属性。新应用已自带一个 `Error` 页面组件供你自定义：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
```

若想了解如何为错误页面设置标题及其他元数据，请参阅 Head 元数据指南中的[错误页面](head.md#error-pages)一节。

<a name="customizing-the-error-handler"></a>
## 自定义错误处理器

若要自定义应用上报和渲染错误的方式，请在 `src/app.rs` 中调用 `with_errors`。其闭包接收 `Errors` 构建器和应用配置，因此你可以根据配置（例如是否配置了错误追踪服务的密钥）按需注册上报器：

```rust
use laravel::prelude::*;

Application::configure()
    .with_errors(|errors, config| {
        // ...
    })
```

<a name="reporting-errors"></a>
### 上报错误

Laravel 会自动记录所有服务端故障。如果你还希望将特定类型的故障发送到外部服务，可以在 `with_errors` 中为该类型注册一个上报器：

```rust
errors.report(|error: &PaymentError| {
    // 将错误发送到你的错误追踪服务...
});
```

如果希望无论错误类型如何都上报所有故障，请使用 `report_all`。其闭包接收 `laravel::Error`，你可以进一步[检查错误详情](#inspecting-errors)：

```rust
errors.report_all(|error| {
    // 将所有故障发送到你的错误追踪服务...
});
```

如果你的错误追踪服务集成了 `tracing`（例如 Sentry），则无需编写自定义上报器。Laravel 会以 `error` 级别记录所有故障，只要[添加了该追踪服务的 tracing layer](logging.md#sentry)，就会自动捕获这些错误。

<a name="ignoring-errors-by-type"></a>
### 按类型忽略错误

如果希望将某些可预期的失败排除在日志和上报器之外，可以使用 `dont_report` 按类型忽略。例如，一个已经对合作方 API 做了自动重试的应用可能会选择忽略 [HTTP 客户端](http-client.md)错误：

```rust
use laravel::http::client;

errors.dont_report::<client::Error>();
```

被忽略的错误仍会照常渲染响应。

<a name="rendering-errors"></a>
### 渲染错误

若想按自己的方式渲染某种特定类型的错误，可以使用 `render` 注册渲染器。你的闭包会收到错误实例、请求对象以及错误的状态码，并返回 `Option<Response>`；返回 `None` 则回退到 Laravel 的默认渲染逻辑。

Laravel 会原封不动地发送渲染器返回的响应，因此请务必包含状态码，否则响应状态码会变成 `200 OK`。如果渲染器同时服务于 API 客户端和浏览器，请检查 `request.wants_json()`。例如，下面的渲染器会为 API 客户端返回包含拒付原因的 JSON，而为浏览器渲染一个 [Inertia 页面](inertia.md#rendering-an-error-as-a-page)：

```rust
use laravel::inertia::props;
use serde_json::json;

errors.render(|error: &PaymentError, request, status| {
    let PaymentError::Declined { reason } = error else {
        return None;
    };

    if request.wants_json() {
        let body = json!({
            "message": error.to_string(),
            "reason": reason,
        });

        return Some((status, Json(body)).into_response());
    }

    let page = request
        .inertia()?
        .render("Billing/CardDeclined", props! { reason => reason });

    Some((status, page).into_response())
});
```

<a name="adjusting-every-error-response"></a>
### 统一调整所有错误响应

如果需要对每一个渲染出来的错误响应做统一调整，可以使用 `respond` 注册回调。它接收已渲染的 `Response`、错误对象和请求对象，并返回最终要发送的响应。例如，下面这段代码会禁止浏览器和代理缓存错误页面：

```rust
errors.respond(|response, _error, _request| {
    response.with_header("cache-control", "no-store")
});
```

如果应用使用了 Inertia，你还可以在发生 `419` 页面过期错误时利用 `respond` 将用户重定向回表单并附上提示消息。详见 Inertia 指南中的[过期页面](inertia.md#expired-pages)一节。

<a name="keeping-input-out-of-old-input"></a>
### 避免敏感输入进入旧输入闪存

当表单验证失败并重定向回原页面时，Laravel 会将提交的字段闪存到 Session 中作为[旧输入（Old Input）](validation.md#errors-and-old-input)。Laravel 永远不会闪存 `password`、`password_confirmation` 或 `current_password`。若要排除其他敏感字段，请使用 `dont_flash` 列出它们，嵌套字段支持使用“点”表示法：

```rust
errors.dont_flash(["ssn", "card.number", "card.cvc"]);
```

<a name="errors-from-packages"></a>
### 来自扩展包的错误

扩展包会在其服务提供者的 `register` 方法中通过 `app.errors()` 配置自身错误，使用的构建器与 `with_errors` 完全相同。由于你应用的 `with_errors` 在所有服务提供者之后运行，因此你为同一错误类型配置的状态码映射会覆盖扩展包的设置，且你的渲染器会优先执行（返回 `None` 时才会回退到扩展包的渲染器）。关于在扩展包中注册错误的更多信息，请参阅扩展包开发指南的[错误](packages.md#errors)一节。

<a name="inspecting-errors"></a>
### 检查错误详情

在上报器、响应调整器以及测试中，你可以通过以下方法检查 `laravel::Error`：

| 方法 | 返回值 |
| --- | --- |
| `status()` | 对应的状态码，如 `StatusCode::PAYMENT_REQUIRED`。 |
| `is::<PaymentError>()` | 判断该错误是否为 `PaymentError`。 |
| `downcast_ref::<PaymentError>()` | 若为该类型，则返回底层 `PaymentError` 的引用。 |
| `chain()` | 依次返回附加的上下文消息、错误本身及其原因链。 |
| `location()` | 错误创建的位置，如 `src/http/handlers/orders.rs:42:31`。 |

<a name="testing-errors"></a>
## 测试错误处理

在 [HTTP 测试](testing.md)中，每个响应都会保留渲染出它的原始错误，因此你可以直接针对错误类型编写断言，而不必去匹配 HTML 文本。使用 `assert_error` 检查渲染的错误类型，使用 `assert_reported` 和 `assert_not_reported` 检查特定错误类型是否被上报（包括通过 `laravel::report` 上报的错误），使用 `assert_nothing_reported` 验证没有任何故障被上报：

```rust
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;

use crate::models::Product;

#[laravel::test]
async fn a_declined_card_is_a_payment_error(app: Application) {
    app.post("/checkout")
        .await
        .assert_payment_required()
        .assert_error::<PaymentError>()
        .assert_nothing_reported();
}

#[laravel::test]
async fn products_show_without_recommendations(app: Application) -> laravel::Result<()> {
    let product = create!(Product { name: "Desk lamp" }).await?;

    let _http = client::fake()
        .with("recommendations.example.com/*", client::failed_connection());

    app.get(format!("/products/{}", product.id))
        .await
        .assert_ok()
        .assert_reported::<client::Error>();

    Ok(())
}
```
