# 请求

- [简介](#introduction)
- [获取请求对象](#accessing-the-request)
- [请求路径、主机与方法](#request-path-host-and-method)
- [请求头](#request-headers)
- [内容协商](#content-negotiation)
- [Cookie](#cookies)
- [获取输入](#input)
    - [读取表单与 JSON 输入](#retrieving-input)
    - [查询字符串输入](#query-string-input)
    - [原始请求体与 JSON](#the-raw-body-and-json)
    - [旧输入](#old-input)
- [文件上传](#files)
    - [获取上传的文件](#retrieving-uploaded-files)
    - [文件名、类型与扩展名](#file-names-types-and-extensions)
    - [保存上传的文件](#keeping-uploaded-files)
- [强类型、带验证的输入](#typed-validated-input)
- [在中间件中处理输入](#input-in-middleware)
    - [转换输入](#transforming-input)

<a name="introduction"></a>
## 简介

Laravel 的 `Request` 类型让你可以方便地操作应用当前正在处理的 HTTP 请求。通过它，你可以读取请求的 URL、请求头、Cookie，以及客户端提交的输入数据和上传文件。例如，注册表单的处理器可以读取用户填写的姓名和邮箱，API 接口可以读取客户端发来的 JSON 数据。

对于绝大多数表单和 API 接口，你其实并不需要直接使用 `Request`。你只需用一个结构体描述期望接收的输入，Laravel 就会在处理器运行前自动完成数据验证。

<a name="accessing-the-request"></a>
## 获取请求对象

有时处理器需要的不仅仅是表单字段，还可能需要读取请求头、Cookie 或请求的 URL。要在处理器中获取当前请求，只需接收一个 `Request` 参数：

```rust
use laravel::prelude::*;

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let locale = request.header("accept-language").unwrap_or("en");

    // 保存用户...

    Ok(redirect!(users::index))
}
```

Laravel 会在处理器运行前读取请求体，因此 JSON 和表单输入可以直接使用。由于会消费请求体，`Request` 参数必须放在处理器参数列表的最后一位。如果处理器还接收路由参数或其他参数，请将它们放在 `Request` 之前：

```rust
use laravel::prelude::*;

pub async fn update(Params(id): Params<u64>, request: Request) -> laravel::Result<Redirect> {
    // 更新指定 ID 的用户...

    Ok(redirect!(users::index))
}
```

<a name="request-path-host-and-method"></a>
## 请求路径、主机与方法

处理器经常需要知道请求发往了哪里。例如，你可能需要根据请求路径高亮导航栏中的当前页面，或者基于完整 URL 构造链接。`Request` 提供了多个方法来读取路径、URL、主机和 HTTP 方法：

```rust
use laravel::http::Method;

request.path();      // "/users/1"
request.url();       // "https://example.com/users/1"（不含查询字符串）
request.full_url();  // "https://example.com/users/1?tab=posts"
request.origin();    // "https://example.com"
request.host();      // "example.com"
request.is_secure(); // 是否通过 HTTPS 发起
request.ip();        // 客户端 IP 地址（`IpAddr` 类型），如 203.0.113.5

if request.method() == Method::POST {
    // ...
}
```

若要检查路径是否匹配某个模式，请使用 `resembles`。`*` 可匹配路径的任意部分，因此 `admin/*` 既匹配 `/admin/users` 也匹配 `/admin/users/1`：

```rust
if request.resembles("admin/*") {
    // ...
}
```

如果应用运行在负载均衡器之后，`ip`、`host` 和 `is_secure` 默认反映的是负载均衡器发向应用的请求，而非客户端的原始请求。一旦你[将负载均衡器配置为受信任代理](middleware.md#trusting-proxies)，它们就会正确反映客户端的真实请求信息。

有时你需要生成带有不同查询字符串的当前页面链接（例如列表排序或翻页）。使用 `full_url_with_query` 添加或替换查询参数，使用 `full_url_without_query` 移除指定参数。例如在 `https://example.com/users?page=2` 页面上：

```rust
// "https://example.com/users?page=2&sort=name"
request.full_url_with_query([("sort", "name")]);
request.full_url_without_query(["page"]);        // "https://example.com/users"
```

关于读取路由参数或检查当前匹配了哪条路由（例如在中间件中），请参阅路由指南中的[访问当前路由](routing.md#accessing-the-current-route)一节。

<a name="request-headers"></a>
## 请求头

要读取客户端发送的某个请求头（例如发起请求的浏览器 `User-Agent`），请使用 `header`；如果客户端未发送该请求头，则返回 `None`。如果你的 API 使用令牌认证客户端，`bearer_token` 可以直接从 `Authorization: Bearer` 请求头中提取令牌：

```rust
let agent = request.header("user-agent"); // Option<&str>
let token = request.bearer_token();       // Option<&str>
```

有时你需要遍历客户端发来的所有请求头（例如在对接 Webhook 时记录服务商发来的全部请求头）。此时可以使用 `headers` 获取请求的 `HeaderMap` 并遍历其中的名称和值。由于请求头的值可能包含非文本字节，请调用 `to_str` 进行转换（非文本值会转换失败）：

```rust
for (name, value) in request.headers() {
    tracing::info!(
        header = %name,
        value = value.to_str().unwrap_or("(not text)"),
        "Webhook header",
    );
}
```

同一个请求头名称也可能对应多个值（例如客户端发送了多个 `Accept` 头）。若要读取全部值，请使用 `get_all`：

```rust
for value in request.headers().get_all("accept") {
    // ...
}
```

<a name="content-negotiation"></a>
## 内容协商

有时同一个 URL 需要服务于多种客户端——比如浏览器期望 HTML 页面，而脚本期望 JSON。客户端会在 `Accept` 请求头中列出它能处理的内容类型，`Request` 提供了几个方法来读取该列表。

要检查客户端是否接受某种类型，请使用 `accepts`。例如，在提供报表的 CSV 导出之前，先确认客户端能够接收 CSV：

```rust
if request.accepts(&["text/csv"]) {
    // 提供 CSV 导出...
}
```

如果要按客户端最偏好的格式返回响应，请将你支持的类型列表传给 `prefers`。它会遵循客户端 `Accept` 头中的顺序和权重（quality values），如果客户端不接受任何一种你提供的类型，则返回 `None`。例如，下面这个处理器对请求 Markdown 的 AI Agent 返回 Markdown，而对浏览器返回 HTML：

```rust
use laravel::http::header;
use laravel::prelude::*;

pub async fn show(request: Request) -> Response {
    let markdown = "# Installation\n\nRun `cargo install laravel-rust-cli`.";

    match request.prefers(&["text/html", "text/markdown"]) {
        Some("text/markdown") => {
            ([(header::CONTENT_TYPE, "text/markdown")], markdown).into_response()
        }
        _ => view("docs.page", data! { markdown }).into_response(),
    }
}
```

如果只需判断客户端是否期望 JSON，请使用 `wants_json`。当客户端最偏好的类型是 JSON 时（例如发送了 `Accept: application/json` 的 API 客户端），它会返回 `true`。例如，下面这个处理器对 API 客户端返回文章 JSON 列表，对其他客户端返回页面：

```rust
use laravel::prelude::*;

use crate::models::Post;

pub async fn index(request: Request) -> laravel::Result<Response> {
    let posts = Post::all().await?;

    if request.wants_json() {
        return Ok(Json(posts).into_response());
    }

    Ok(view("posts.index", data! { posts }).into_response())
}
```

浏览器和部分前端库（包括 Inertia）可能会在用户点击链接之前预加载页面，以便点击时瞬间呈现。这类请求会携带 `Sec-Purpose: prefetch` 或 `Purpose: prefetch` 请求头，`prefetch` 会为其返回 `true`。由于用户最终未必会真正浏览预加载的页面，请跳过页面浏览量统计等副作用操作：

```rust
if !request.prefetch() {
    // 统计页面浏览量...
}
```

<a name="cookies"></a>
## Cookie

要读取浏览器发送的 Cookie（例如用户选择的颜色主题），请使用 `cookie`。在 `web` 路由组中，Laravel 会加密 Cookie，因此 `cookie` 会自动返回解密后的值。如果浏览器篡改了 Cookie 值，`cookie` 将返回 `None`：

```rust
let theme = request.cookie("theme"); // Option<String>
```

关于设置和删除 Cookie 的更多内容，请参阅 Cookie 指南中的[发送 Cookie](cookies.md#sending-cookies)一节。

<a name="input"></a>
## 获取输入

<a name="retrieving-input"></a>
### 读取表单与 JSON 输入

要从提交的表单或 JSON 请求体中读取输入，请定义一个结构体来描述处理器期望的字段。使用结构体能让处理器只关注自己声明的字段，并防止查询字符串参数意外混入表单或 JSON 载荷中。如果字段需要长度限制等验证规则，请使用 [`Valid<T>`](#typed-validated-input)；如果不需要验证规则，只需用 `#[laravel::input]` 标注结构体，然后调用 `parse` 直接反序列化请求体：

```rust
use laravel::prelude::*;

#[laravel::input]
pub struct NewUser {
    name: String,
    email: String,
    #[serde(default)]
    subscribe: bool,
}

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let user: NewUser = request.parse()?;

    // 保存用户...

    Ok(redirect!(users::index))
}
```

读取 HTML 表单提交时，`parse` 会自动将文本字段转换为结构体字段对应的类型，例如将 `age=42` 转为 `u32`，或将已勾选复选框的 `"on"` 转为 `true`。由于浏览器在提交表单时会省略未勾选的复选框，请为复选框对应的 `bool` 字段加上 `#[serde(default)]`，使其默认为 `false`。对于可能被省略或为 `null` 的可选字段，请用 `Option` 包裹字段类型。

嵌套表单字段也会像 JSON 对象和数组一样反序列化为嵌套结构体和列表。例如，`address[city]` 会填充 `address` 结构体的 `city` 字段，`items[0][sku]` 会填充 `items` 列表第一项的 `sku` 字段。

如果输入不符合你的类型定义，`parse` 会返回 [`InvalidInput`](errors.md#invalid-input) 错误，列出每个出错的字段及其提示消息（如 `"The email field is required."`）。Laravel 对此错误的处理与验证失败完全一致：浏览器请求会重定向回原表单，其他客户端则会收到 `422` 响应。这些默认提示均为 Laravel 验证规则的英文消息；如果你想自定义提示消息或为字段指定更友好的名称，请改用 `Valid<T>`，详见表单验证指南中的[自定义消息与字段标签](validation.md#custom-messages-and-labels)一节。

Laravel 的默认中间件会修剪除密码外所有输入值两端的空白字符，并将空字符串转换为 `null`（对查询字符串和请求体均生效）。若要关闭其中某项行为或豁免特定字段，请参阅中间件指南中的[自定义默认中间件](middleware.md#customizing-the-defaults)一节。

<a name="query-string-input"></a>
### 查询字符串输入

搜索页或列表页通常从查询字符串中读取过滤条件，例如 `/products?status=archived&max_price=50`。用 `#[laravel::query]` 标注一个结构体，并在处理器中接收 `Query<T>` 参数即可。它仅读取查询字符串（忽略任何请求体），并将文本解析为日期、枚举、数字等强类型字段：

```rust
use laravel::prelude::*;
use laravel::time::civil::Date;

#[derive(Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Active,
    Archived,
}

#[laravel::query]
pub struct ProductFilters {
    #[default]
    q: String,
    #[default = 1]
    #[validate(min_value(1))]
    page: u32,
    status: Option<Status>,
    max_price: Option<f64>,
    since: Option<Date>,
}

pub async fn index(Query(filters): Query<ProductFilters>) -> String {
    let max_price = filters.max_price.unwrap_or(100.0);

    // 列出商品...

    format!("Page {} for '{}' up to {max_price}", filters.page, filters.q)
}
```

`#[laravel::query]` 对所有带有回退值的字段（`Option<T>`、`#[default]` 或 `#[default = value]`）都采用宽松解析策略。当用户提交空搜索表单（`?q=&page=`）或打开过期的书签（`?status=deleted&page=abc`）时，Laravel 会自动丢弃无效参数并使用 `None` 或字段默认值，而不会导致整个页面报错。你也可以附加 `#[validate(..)]` 规则（如上方的 `#[validate(min_value(1))]`），这样 `?page=0` 就会回退为 `1`。

未使用 `Option` 或 `#[default]` 的字段则为必填参数（例如 OAuth 回调中的 `code: String`）。如果必填参数缺失、为空或无效，Laravel 会返回 `400 Bad Request` 及 [`InvalidInput`](errors.md#invalid-input) 错误。在 `web` 组的路由上，浏览器会收到 HTML 错误页面而非重定向；期望 JSON 的请求以及 `api` 组的所有请求则会收到列出各字段错误的 JSON 响应。

由于 `Query<T>` 不读取请求体，它可以出现在处理器参数列表的任意位置，包括放在 `Valid<T>` 或 `Request` 之前。如果处理器已经接收了 `Request`，也可以直接调用 `request.query::<ProductFilters>().await?`。

<a name="the-raw-body-and-json"></a>
### 原始请求体与 JSON

`Valid<T>` 和 `request.parse()` 只能读取带名称的字段，因此无法读取顶层是数组或单个值的 JSON 请求体（例如 `[{"sku": "A"}]`）。若要将 JSON 请求体直接反序列化为列表或单个值，请改用 `request.json()`：

```rust
use laravel::prelude::*;

#[laravel::input]
pub struct Item {
    sku: String,
    quantity: u32,
}

pub async fn import(request: Request) -> laravel::Result<String> {
    let items: Vec<Item> = request.json()?;

    // 导入条目...

    Ok(format!("Imported {} items", items.len()))
}
```

如果请求体不是合法的 JSON，`json` 会返回 `400` 错误；如果 JSON 结构不符合目标类型，则会返回 `422` 错误并指明具体字段（例如第二项缺少 `sku` 时提示 `"The 1.sku field is required."`）。

有时你需要获取客户端发来的原始字节（例如验证 Stripe Webhook 的签名），此时可以使用 `content`。它会在 Laravel 解析或修剪空白之前，原封不动地返回客户端发送的请求体：对于 JSON 请求体，返回原始 JSON 文本（如 `{"name":"  Taylor  "}`）；对于 URL 编码表单，返回编码后的文本（如 `name=++Taylor++`）；无请求体的请求返回空值；而对于 `multipart/form-data` 请求体，由于 Laravel 会将上传文件流式保存到磁盘而非全部保留在内存中，因此 `content` 返回 `None`：

```rust
let payload = request.content().or_abort(400)?;
let signature = request.header("stripe-signature").or_abort(400)?;

// 使用 payload 验证签名...
```

<a name="old-input"></a>
### 旧输入

当表单验证失败时，Laravel 会将表单输入闪存到 Session 中，以便你在重绘表单时回填用户刚才输入的内容。模板中通常使用 `old` 读取这些旧输入，详见表单验证指南中的[显示错误与旧输入](validation.md#errors-and-old-input)一节。

如果你想在处理器中读取旧输入，只需在请求上配合期望的类型调用 `old`。当字段不存在、值与期望类型不匹配或请求没有 Session 时，它返回 `None`：

```rust
let name: Option<String> = request.old("name");
let tags = request.old::<Vec<String>>("tags").unwrap_or_default();
```

如果要在自定义检查失败后手动闪存输入，可以在重定向返回时调用 `with_input(&request)`：

```rust
return Ok(Redirect::back().with_input(&request));
```

> [!NOTE]
> 如果你的应用使用 [Inertia](inertia.md)，则无需使用旧输入，因为 Inertia 表单会自动在浏览器端保留用户的输入。

<a name="files"></a>
## 文件上传

<a name="retrieving-uploaded-files"></a>
### 获取上传的文件

当用户上传头像或为文章添加照片附件时，文件会通过 `multipart/form-data` 请求体发送过来。请在[已验证结构体](validation.md#files)中将每个上传文件声明为 `UploadedFile` 字段（与其他表单字段并列），并直接在该字段上标注文件验证规则：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, max_length(255))]
    name: String,
    #[validate(image, max_kilobytes(2048))]
    avatar: Option<UploadedFile>,
}

pub async fn update(Valid(form): Valid<UpdateProfile>) -> laravel::Result<Redirect> {
    if let Some(avatar) = form.avatar {
        // ...
    }

    Ok(Redirect::back())
}
```

对于用户可留空不传的文件，请使用 `Option<UploadedFile>`；如果用户提交表单时未选择文件，该字段为 `None`。对于名为 `photos[]` 的多文件上传控件（`multiple`），请使用 `Vec<UploadedFile>`，它会按用户选择的顺序保存所有文件。

默认情况下，包含文件上传的表单上限为 16 MB，最多允许上传 20 个文件。如果某条路由需要接收更大的文件，请为其单独挂载 [`LimitUploads`](middleware.md#body-size) 中间件，如 `.middleware(LimitUploads::megabytes(100))`。若要允许上传更多文件，请设置 `SERVER_MAX_FILE_UPLOADS` 环境变量。超出任一限制的表单会在处理器运行前直接收到 `413` 响应。

<a name="file-names-types-and-extensions"></a>
### 文件名、类型与扩展名

`UploadedFile` 提供了获取用户上传文件信息（如大小和类型）的方法：

```rust
let name = avatar.client_name();          // "Taylor's photo.PNG"
let size = avatar.size();                 // 字节数
let content_type = avatar.content_type(); // Some("image/png")
let extension = avatar.extension();       // Some("png")
```

Laravel 是通过读取文件开头的魔数（前几个字节）来判断 `content_type` 和 `extension` 的，而不是盲信用户提交的文件名。大多数二进制格式（如 PNG 图片和 PDF）开头都有可识别的签名，而 CSV 和纯文本等文本格式没有，因此这两个方法对文本文件会返回 `None`。若要接收 CSV 上传，请改用 `extensions` 规则检查文件名，详见验证指南的[文件](validation.md#files)一节。

> [!WARNING]
> `client_name`、`client_extension` 和 `client_content_type` 返回的都是用户浏览器声称的值。切勿依赖它们来判断文件的真实类型，也绝对不要直接将客户端文件名用作文件路径。

有时你需要亲自读取上传文件的内容（例如导入 CSV 文件中的联系人）。对于小文件，可以使用 `bytes` 将整个文件读入内存。例如，下面这个处理器逐行读取上传的 CSV：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct ImportContacts {
    #[validate(required, extensions("csv"), max_kilobytes(1024))]
    contacts: UploadedFile,
}

pub async fn import(Valid(form): Valid<ImportContacts>) -> laravel::Result<Redirect> {
    let bytes = form.contacts.bytes().await?;
    let contents = String::from_utf8_lossy(&bytes);

    for row in contents.lines() {
        // 导入联系人...
    }

    Ok(Redirect::back())
}
```

对于大文件，一次性全部读入内存并不可取。Laravel 会将每个上传文件保存为临时文件，`path` 会返回该临时文件的路径，方便你直接传给流式解析库（如 CSV 解析器）：

```rust
let path = form.contacts.path(); // &Path
```

<a name="keeping-uploaded-files"></a>
### 保存上传的文件

Laravel 将每次上传的文件保存在临时目录中，并在请求结束后自动删除。若要永久保存上传的文件，请使用 `store` 将其存入你的[文件存储磁盘](filesystem.md)。只需传入目标目录名，Laravel 会自动为文件生成一个唯一且随机的文件名：

```rust
let path = avatar.store("avatars").disk("public").await?;
```

`store` 会返回文件在磁盘上的路径，你可以将其存入数据库以便日后读取。如果省略 `.disk(..)`，Laravel 会将文件保存到默认磁盘。

如果想自行指定文件名，请使用 `store_as`，并在目录名之后传入文件名：

```rust
let path = avatar.store_as("avatars", "profile.png").disk("public").await?;
```

关于存储上传文件（包括先验证再存储）的更多内容，请参阅文件存储指南中的[文件上传](filesystem.md#file-uploads)一节。

<a name="typed-validated-input"></a>
## 强类型、带验证的输入

若要将表单字段或 JSON 请求体作为强类型结构体接收，请用 `#[laravel::input]` 标注结构体，并在处理器中接收 `Valid<T>` 参数。例如，下面这个处理器接收新用户的姓名和邮箱地址：

```rust
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct NewUser {
    #[validate(required, max_length(100))]
    name: String,
    #[validate(required, email)]
    email: String,
}

pub async fn store(Valid(user): Valid<NewUser>) -> Redirect {
    // 保存用户...

    redirect!(users::index)
}
```

只有当输入符合结构体定义且通过所有验证规则时，你的处理器才会执行。否则，浏览器请求会被重定向回原表单并附带错误信息与用户输入，API 客户端则会收到列出所有错误的 `422` JSON 响应。由于 `Valid<T>` 会读取请求体，它必须是处理器的最后一个参数。更多可用规则请参阅[表单验证指南](validation.md)。

<a name="input-in-middleware"></a>
## 在中间件中处理输入

[中间件](middleware.md)同样会接收 `Request`。由于请求在没有代码读取之前不会加载请求体，中间件最初看不到表单或 JSON 请求体的字段。要在中间件中读取请求体输入，请先调用 `load_input`，再使用 `parse` 反序列化所需字段。例如，下面这个中间件记录每次登录尝试的邮箱地址：

```rust
use laravel::http::{Next, Request, Response, middleware};

#[laravel::input]
struct LoginAttempt {
    email: Option<String>,
}

#[middleware]
pub async fn log_login_attempts(
    mut request: Request,
    next: Next,
) -> laravel::Result<Response> {
    request.load_input().await?;

    let attempt: LoginAttempt = request.parse()?;
    tracing::info!(email = attempt.email, "Login attempt");

    Ok(next.run(request).await)
}
```

<a name="transforming-input"></a>
### 转换输入

有时你希望中间件在所有路由上统一修改某个输入字段，同时又不想强制提前加载请求体。此时可以使用 `transform_input`。一旦请求读取输入，Laravel 就会对查询字符串和请求体中的字段执行你的转换逻辑。Laravel 内置的 `TrimStrings` 和 `ConvertEmptyStringsToNull` 中间件正是基于此实现的。例如，下面这个中间件会将 `email` 字段转为小写：

```rust
use laravel::http::{Next, Request, Response, middleware};
use serde_json::Value;

#[middleware]
pub async fn lowercase_emails(mut request: Request, next: Next) -> Response {
    request.transform_input(|input| {
        if let Some(Value::String(email)) = input.get_mut("email") {
            *email = email.to_lowercase();
        }
    });

    next.run(request).await
}
```

如果你只需要对输入或查询结构体上的特定字段进行大小写转换，可以直接在字段上标注 `#[transform(lowercase)]` 或 `#[transform(uppercase)]`，而无需编写中间件。详情请参阅表单验证指南中的[转换输入字段](validation.md#transforming-input-fields)一节。
