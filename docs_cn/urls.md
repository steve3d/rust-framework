# URL 生成

- [简介](#introduction)
- [配置](#configuration)
- [生成路由 URL](#urls-for-routes)
    - [路由参数](#route-parameters)
    - [域名参数](#domain-parameters)
    - [模型与自定义类型](#models-and-your-own-types)
- [生成路径 URL](#urls-for-paths)
    - [扩展包静态资源](#package-assets)
- [获取当前 URL](#the-current-url)
- [签名 URL](#signed-urls)
    - [验证签名路由请求](#validating-signed-route-requests)
    - [响应无效的签名路由](#responding-to-invalid-signed-routes)

<a name="introduction"></a>
## 简介

`laravel::url` 模块提供了一系列辅助函数，用于生成指向应用路由、路径和扩展包静态资源的绝对 URL。例如，在构造链接到文章评论的 API 响应，或向客户发送包含退订链接的邮件时，`laravel::url` 会使用正确的协议和主机名构建完整 URL。

你还可以生成签名 URL（Signed URL），防止路由参数和查询参数被篡改，或让链接在一段时间后自动过期。

<a name="configuration"></a>
## 配置

在处理 HTTP 请求期间，生成的 URL 会使用该请求到达时的协议和主机名。在请求之外（例如在[队列任务](queues.md)或[控制台命令](console.md)中），Laravel 则改用 `APP_URL` 环境变量。请务必在生产环境中将 `APP_URL` 设置为应用的公开访问地址，避免后台任务发出的链接指向 `http://localhost`：

```ini
APP_URL=https://example.com
```

<a name="urls-for-routes"></a>
## 生成路由 URL

将路由的处理器函数传给 `route!` 宏（已包含在 [prelude](prelude.md) 中），即可生成指向该路由的 URL。由于链接直接引用处理器，因此当你修改路由的 URI 时，所有生成的 URL 都会自动更新；如果你重命名或删除了处理器，编译器会直接报错，避免留下失效链接。

例如，假设注册了路由 `route.get("/users/{user}", users::show)`，可以这样生成用户 `1` 的 URL：

```rust
use laravel::prelude::*;

let url = route!(users::show, 1)?; // "http://example.com/users/1"
```

`route!` 返回 `laravel::Result`，因为处理器可能尚未注册到任何路由，或者缺少必需参数。在处理器中，使用 `?` 即可将该失败转为[错误](errors.md)响应。在泛型代码等需要函数而非宏的场景中，可以直接调用 `url::route(handler, params)`。

在模板中，请改为以字符串形式传入处理器路径，例如 `{{ route("users::show", user) }}`。关于在视图中生成链接的更多内容，请参阅模板指南的 [URL 生成](templates.md#urls)一节。若要在处理器中将用户重定向到某个路由，请返回接收相同参数的 [`redirect!`](responses.md#redirecting-to-routes)。

<a name="route-parameters"></a>
### 路由参数

对于没有参数的路由，只需传入处理器本身；对于包含 `{placeholders}` 的路由，按顺序传入位置参数：

```rust
route!(home::show)?;           // "http://example.com"
route!(users::show, 1)?;       // "http://example.com/users/1"
route!(comments::show, 1, 2)?; // "http://example.com/posts/1/comments/2"
```

你也可以使用 `key = value` 按名称传参。命名参数支持在同一次调用中混用模型、数字和字符串；任何不匹配路由占位符的命名参数都会自动追加到 URL 的查询字符串中：

```rust
// "http://example.com/users?page=2"
route!(users::index, page = 2)?;

// "http://example.com/users/1?tab=posts"
route!(users::show, user = 1, tab = "posts")?;
```

对于不是合法 Rust 标识符的查询参数名，请用引号括起键名，例如 `route!(users::index, "utm-source" = "newsletter")?`。

若要省略末尾的[可选参数](routing.md#optional-parameters)，可以直接不传或传入 `None`。传入 `None` 方便你将处理器收到的 `Option` 值直接转发给 `route!`。对于 `/archive/{year?}/{month?}` 路由：

```rust
route!(archive::show)?;                 // "http://example.com/archive"
route!(archive::show, 2026, 10)?;       // "http://example.com/archive/2026/10"
route!(archive::show, 2026, None::<u8>)?; // "http://example.com/archive/2026"
```

<a name="domain-parameters"></a>
### 域名参数

当路由定义在[子域名路由组](routing.md#domain-routing)中时，`route!` 会根据该域名构建 URL 的主机部分。你必须显式传入域名参数，因为 Laravel 不会从当前请求中推断它们。位置参数会先填充域名占位符，再填充路径占位符。

例如，对于位于 `{account}.example.com` 路由组中的 `/users/{user}` 路由：

```rust
// "http://acme.example.com/users/42"
route!(users::show, "acme", 42)?;

// "http://acme.example.com/users/42"
route!(users::show, account = "acme", user = 42)?;
```

<a name="models-and-your-own-types"></a>
### 模型与自定义类型

由于你经常需要为[模型](models.md)生成链接，因此可以直接将模型引用作为路由参数传入。Laravel 会自动提取模型的主键、自定义的 `route_key`，或者路由占位符中指定的列（如 `{post:slug}` 中的 `slug`）。

例如，下面这个 API 处理器返回文章内容及其评论列表的 URL：

```rust
use laravel::prelude::*;
use serde_json::{Value, json};

use crate::models::Post;

pub async fn show(post: Post) -> laravel::Result<Json<Value>> {
    Ok(Json(json!({
        "title": post.title,
        // "http://example.com/posts/42/comments"
        "comments_url": route!(comments::index, &post)?,
    })))
}
```

字符串、整数、UUID 和 ULID 都开箱即用地支持作为路由参数。如果想传入自定义类型（如枚举），请为其实现 `RouteParam` trait：

```rust
use laravel::prelude::*;
use laravel::url::RouteParam;

pub enum Category {
    Engineering,
    Design,
    Product,
}

impl RouteParam for Category {
    fn to_route_param(&self) -> String {
        match self {
            Self::Engineering => "engineering",
            Self::Design => "design",
            Self::Product => "product",
        }
        .to_owned()
    }
}

// "http://example.com/articles/engineering"
let url = route!(articles::by_category, Category::Engineering)?;
```

<a name="urls-for-paths"></a>
## 生成路径 URL

有时你需要为没有对应路由处理器的路径生成绝对 URL，例如 `public` 目录中的静态文件。将路径传给 `url::to`，Laravel 会自动拼接应用的协议和主机名；如果传入的已经是完整 URL（如 `https://laravel.com`），`url::to` 会原样返回：

```rust
use laravel::url;

let url = url::to("/about"); // "http://example.com/about"
```

<a name="package-assets"></a>
### 扩展包静态资源

[扩展包](packages.md#assets)可以提供自带的 CSS、JavaScript 和图片。若要生成指向其中某个文件的 URL，请传入扩展包的资源命名空间和文件路径调用 `url::vendor_asset`。Laravel 会在查询字符串中附加文件内容的哈希值，确保文件更新后浏览器能自动拉取最新版本：

```rust
// "http://example.com/vendor/inspire/inspire.css?id=34b6aba934cd2bfe"
let url = url::vendor_asset("inspire", "inspire.css");
```

<a name="the-current-url"></a>
## 获取当前 URL

要在处理器中读取当前传入请求的 URL，请对 `Request` 调用 `url` 或 `full_url`；要读取用户上一页访问的 URL，请对 [Session](session.md) 调用 `previous_url`：

```rust
use laravel::prelude::*;

pub async fn show(request: Request) -> laravel::Result<String> {
    let current = request.url();                       // "http://example.com/users"
    let with_query = request.full_url();               // "http://example.com/users?page=2"
    let previous = request.session()?.previous_url();  // Some("http://example.com/dashboard")

    // ...
}
```

关于在当前页面 URL 上增删查询参数以生成新链接的方法，请参阅请求指南中的[请求路径、主机与方法](requests.md#request-path-host-and-method)一节。

<a name="signed-urls"></a>
## 签名 URL

有些链接无需用户登录即可代表用户执行操作，例如邮件简报中的退订链接。由于该路由是公开可访问的，你必须验证 URL 中的用户 ID 或其他参数未被篡改。签名 URL 会在查询字符串末尾附带一个加密的 `signature` 哈希，使 Laravel 能够检测出 URL 的任何部分是否被修改过。

要创建指向某条路由的签名 URL，请调用 `url::signed_route`，其参数用法与 `url::route` 一致：

```rust
use laravel::url;

// "http://example.com/unsubscribe/1?signature=…"
let url = url::signed_route(newsletter::unsubscribe, 1)?;
```

如果希望链接在一段时间后过期（例如临时发票下载链接），请使用 `url::temporary_signed_route`，并传入从当前起算的时长（如 `30.minutes()`）或具体的过期[时刻](time.md)：

```rust
use laravel::prelude::*;
use laravel::url;

let url = url::temporary_signed_route(invoices::download, 30.minutes(), 42)?;
```

Laravel 使用应用的 `APP_KEY` 对 URL 进行签名，因此未设置 `APP_KEY` 时签名会失败。此外，签名 URL 占用了 `signature` 和 `expires` 这两个查询参数名，请避免在自己的路由或查询参数中使用它们。

<a name="validating-signed-route-requests"></a>
### 验证签名路由请求

要自动拒绝没有有效签名的请求，请在路由文件中为该路由挂载 `ValidateSignature` [中间件](middleware.md#assigning-middleware-to-routes)。当签名缺失、无效或已过期时，它会返回 `403` 响应：

```rust
use laravel::http::middleware::ValidateSignature;

route
    .get("/unsubscribe/{user}", newsletter::unsubscribe)
    .middleware(ValidateSignature);
```

如果更希望在处理器内部手动校验签名，可以对 `Request` 调用 `has_valid_signature`：

```rust
use laravel::prelude::*;

pub async fn unsubscribe(request: Request) -> laravel::Result<Redirect> {
    laravel::abort_unless(request.has_valid_signature(), 403)?;

    // 为用户退订...

    Ok(Redirect::to("/"))
}
```

> [!WARNING]
> 签名仅校验 URL，而不覆盖请求体。请务必从路由参数或通过 [`Query<T>`](requests.md#query-string-input) / `request.query()` 从查询字符串中读取已签名的值，切勿从 `Valid<T>` 或 `request.parse()` 中读取。

某些邮件服务商会自动在发出邮件的链接后追加跟踪参数（如 `utm_source`），从而破坏签名校验。若要在单条路由上放行特定的查询参数，可将它们传给 `ValidateSignature::ignore(...)`：

```rust
route
    .get("/unsubscribe/{user}", newsletter::unsubscribe)
    .middleware(ValidateSignature::ignore(["utm_source", "utm_campaign"]));
```

若要在全应用范围内对所有签名 URL 忽略特定跟踪参数，请在 `APP_SIGNED_URL_IGNORE` 环境变量中列出它们。`request.has_valid_signature()` 同样会忽略这些参数：

```ini
APP_SIGNED_URL_IGNORE=utm_source,utm_campaign,fbclid
```

由于被忽略的参数不受签名保护，任何人都可以修改它们，因此切勿信任其值。

如果应用运行在终止 TLS 的负载均衡器之后，请务必[信任该负载均衡器](middleware.md#trusting-proxies)。否则所有请求在应用看来都是通过 `http` 到达的，导致按 `https` 签名的 URL 校验失败。

<a name="responding-to-invalid-signed-routes"></a>
### 响应无效的签名路由

当用户打开已过期或被篡改的签名链接时，Laravel 默认返回通用的 `403` 错误页面。底层触发的错误是 `InvalidSignature`，它区分了临时链接超时的 `InvalidSignature::Expired` 和签名缺失或错误的 `InvalidSignature::Incorrect`。

若要渲染自定义响应（例如在链接过期时提示用户重新发送），请在 `src/app.rs` 中注册一个错误[渲染器](errors.md#rendering-errors)：

```rust
use laravel::url::InvalidSignature;

.with_errors(|errors, _| {
    errors.render(|invalid: &InvalidSignature, _request, status| {
        if *invalid == InvalidSignature::Expired {
            return Some((status, "This link has expired. Please request a new one."));
        }

        None
    });
})
```
