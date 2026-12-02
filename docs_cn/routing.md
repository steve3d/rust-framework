# 路由

- [基础路由](#basic-routing)
    - [默认路由文件](#the-default-route-files)
    - [可用的路由方法](#available-router-methods)
    - [重定向路由](#redirect-routes)
    - [视图与 Inertia 路由](#view-and-inertia-routes)
    - [查看所有路由](#listing-your-routes)
- [路由参数](#route-parameters)
    - [可选参数](#optional-parameters)
    - [限制参数值](#restricting-parameter-values)
    - [路由参数中的模型绑定](#records-in-route-parameters)
- [链接到路由](#routes-are-identified-by-their-handlers)
- [路由组](#route-groups)
    - [路径前缀](#prefixes)
    - [中间件](#middleware)
    - [子域名路由](#domain-routing)
    - [Head 元数据](#head-metadata)
- [资源路由](#resource-routes)
    - [只注册部分操作](#partial-resources)
    - [将资源嵌套在父级模块中](#nested-resources)
    - [单数资源](#single-resources)
    - [为部分操作添加中间件](#resource-middleware)
- [兜底路由（Fallback）](#fallback-routes)
- [表单方法伪造](#form-method-spoofing)
- [访问当前路由](#accessing-the-current-route)
- [CORS 跨域](#cors)
- [健康检查路由](#the-health-route)

<a name="basic-routing"></a>
## 基础路由

当用户访问应用页面或提交表单时，Laravel 会根据请求的 HTTP 方法和 URI（如 `GET /greeting`）查找匹配的路由，路由决定了由哪段代码来处理该请求。最简单的路由直接将一个 URI 绑定到一个返回响应的闭包：

```rust
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.get("/greeting", async || "Hello World");
}
```

闭包也可以通过参数声明它需要的数据，Laravel 会在请求到来时自动注入。例如，接收 `User` 参数的闭包会收到 URI 中 ID 对应的用户，因此访问 `/users/1` 会返回 ID 为 1 的用户名。如果不存在该 ID 的用户，Laravel 则会返回 `404` 页面：

```rust
use crate::models::User;

pub fn routes(route: &mut Router) {
    route.get("/users/{user}", async |user: User| user.name);
}
```

闭包适合用来快速编写简单页面，但随着应用不断壮大，塞满闭包的路由文件会变得难以阅读，因为所有页面的逻辑都混在了一起。因此，大多数路由应该指向[处理器（Handler）](handlers.md)——即存放在 `src/http/handlers` 各自模块中的异步函数。路由文件只保留简洁的 URI 列表，每个页面的代码则放在各自的处理器中。处理器的参数是提取器，如[请求对象](requests.md)、[服务](container.md)或[路由参数](#route-parameters)，并返回一个[响应](responses.md)：

```rust
use crate::http::handlers::users;

pub fn routes(route: &mut Router) {
    route.get("/users", users::index);
    route.get("/users/{user}", users::show);
    route.post("/users", users::store);
}
```

<a name="the-default-route-files"></a>
### 默认路由文件

路由文件本质上是一个接收 `Router` 的函数。你的应用将路由文件存放在 `src/routes` 中，并在 `src/app.rs` 里注册它们：

```rust
Application::configure()
    .with_routing(|routing, _| {
        routing
            .web(routes::web::routes)
            .api(routes::api::routes);
    })
```

对于绝大多数应用，你都可以从 `src/routes/web.rs` 开始定义路由。通过 `web` 注册的路由会运行在 `web` [中间件组](middleware.md#middleware-groups)中，为你提供 Session 会话、加密 Cookie 以及 [CSRF 防护](csrf.md)。

如果其他应用、脚本或外部服务需要调用你的 API，请在 `src/routes/api.rs` 中定义这些路由。通过 `api` 注册的路由是无状态的，运行在 `api` 中间件组中。Laravel 会自动为 `src/routes/api.rs` 中的所有 URI 加上 `/api` 前缀，因此该文件中定义的 `/users` 路由实际响应 `/api/users`。你可以通过 `api_prefix` 修改这个前缀：

```rust
routing.api(routes::api::routes).api_prefix("/api/v1");
```

如果你想注册一个不属于上述任何中间件组的路由文件，请使用 `routes`。其中的路由不会启用 Session、CSRF 校验或自动前缀，由你自行决定挂载哪些中间件：

```rust
// src/app.rs
.with_routing(|routing, _| {
    routing
        .web(routes::web::routes)
        .api(routes::api::routes)
        .routes(routes::webhooks::routes);
})
```

```rust
// src/routes/webhooks.rs
use laravel::prelude::*;

use crate::http::handlers::webhooks;
use crate::http::middleware::verify_stripe_signature;

pub fn routes(route: &mut Router) {
    route.middleware(verify_stripe_signature).group(|route| {
        route.post("/webhooks/stripe", webhooks::stripe);
    });
}
```

你可以多次调用 `web`、`api` 和 `routes`，将路由拆分到多个文件中。

`with_routing` 闭包的第二个参数是应用的配置对象，因此你可以按环境条件决定是否注册某些路由：

```rust
.with_routing(|routing, config| {
    routing.web(routes::web::routes);

    if config.app.debug {
        routing.web(routes::debug::routes);
    }
})
```

<a name="available-router-methods"></a>
### 可用的路由方法

路由器为每种 HTTP 动词都提供了对应的方法：

```rust
route.get(uri, handler);
route.post(uri, handler);
route.put(uri, handler);
route.patch(uri, handler);
route.delete(uri, handler);
route.options(uri, handler);
```

`GET` 路由同时也会响应 `HEAD` 请求。如果需要同时响应多个 HTTP 方法，请使用 `on`；若要响应所有 HTTP 方法，请使用 `any`：

```rust
use laravel::http::Method;

route.on(&[Method::GET, Method::POST], "/search", search::show);
route.any("/webhooks/stripe", webhooks::stripe);
```

<a name="redirect-routes"></a>
### 重定向路由

如果某条路由只是为了重定向到另一个 URI，则无需编写处理器。使用 `redirect` 返回 `302` 临时重定向，或使用 `permanent_redirect` 返回 `301` 永久重定向：

```rust
route.redirect("/here", "/there");
route.permanent_redirect("/here", "/there");
```

当你需要调整站点路径结构时，重定向尤其有用。假设博客文章从 `/posts` 迁移到了 `/articles`，而访客和搜索引擎仍保留着旧链接，此时可以将它们重定向到新路径。目标路径中可以复用原 URI 中的参数：

```rust
route.permanent_redirect("/posts/{post}", "/articles/{post}");
route.permanent_redirect("/blog/{*slug}", "https://blog.example.com/{*slug}");
```

第二条重定向使用了通配符参数 `{*slug}`，它会捕获路径剩余的全部内容（包括斜杠）。因此 `/blog/2026/hello-world` 会被重定向到 `https://blog.example.com/2026/hello-world`，非常适合将整个栏目迁移到新域名的场景。

<a name="view-and-inertia-routes"></a>
### 视图与 Inertia 路由

有些页面背后没有任何业务逻辑（例如“关于我们”或“定价”页面），内容完全写在模板里。专门为此写一个只负责渲染页面的处理器显得多余，因此可以直接在路由上渲染[视图](views.md)或 [Inertia](inertia.md) 页面。传入视图名称调用 `view`，或传入页面组件名称调用 `inertia`：

```rust
route.view("/about", "about");
route.inertia("/pricing", "Pricing");
```

这类视图仅能访问[全局共享给所有视图的数据](views.md#sharing-data-with-all-views)，Inertia 页面也仅能访问[共享属性（Shared Props）](inertia.md#shared-data)。如需传递更多数据，请编写处理器。此外，这类路由和重定向路由都没有可供[链接的处理器](#routes-are-identified-by-their-handlers)，请直接使用它们的 URI 进行链接。

<a name="listing-your-routes"></a>
### 查看所有路由

运行 `route:list` [控制台命令](console.md)可以概览应用定义的所有路由：

```shell
laravel route:list
```

该命令还支持几个常用选项：`-v` 会显示每条路由挂载的中间件，`--json` 会以 JSON 格式输出路由列表以便脚本或其他工具处理。如果只想查看部分路由，可以使用 `--path=admin` 按 URI 过滤，或使用 `--handler=users` 按处理器过滤。

<a name="route-parameters"></a>
## 路由参数

若要捕获 URI 中的某一段（例如用户 ID），请用花括号定义路由参数：

```rust
route.get("/users/{user}", users::show);
route.get("/posts/{post}/comments/{comment}", comments::show);
```

处理器通过 `Params` 提取器接收参数，它会自动将参数解析为你指定的类型（如 `u64` 或 `String`）。多个参数会按 URI 中出现的顺序作为元组传入：

```rust
use laravel::prelude::*;

pub async fn show(Params(id): Params<u64>) -> String {
    format!("User {id}")
}

pub async fn show_comment(Params((post, comment)): Params<(u64, u64)>) -> String {
    format!("Comment {comment} on post {post}")
}
```

如果参数无法解析为目标类型（例如 `u64` 参数收到 `/users/taylor`），请求会直接返回 `404`，处理器不会运行。

写作 `{*path}` 的通配符参数会捕获 URI 剩余的所有部分，包括其中的斜杠：

```rust
route.get("/files/{*path}", files::show);
```

当多条路由都能匹配同一个 URI 时，Laravel 会逐段比较匹配优先级：固定路径段（如 `create`）优先于普通参数（如 `{user}`），普通参数优先于通配符参数（如 `{*path}`）。因此，即使你先注册了 `/users/{user}`，访问 `/users/create` 依然会命中 `/users/create` 路由。

<a name="optional-parameters"></a>
### 可选参数

在参数名后加上 `?` 可以使该路径段变为可选。可选参数必须位于 URI 的末尾：

```rust
route.get("/archive/{year?}/{month?}", archive::show);
```

上述路由同时匹配 `/archive`、`/archive/2026` 和 `/archive/2026/10`。请为每个可选参数使用 `Option` 类型，并在处理器中处理默认值。下面的处理器将参数接收到一个结构体中，使字段命名清晰，避免混淆 `params.year` 和 `params.month`：

```rust
use laravel::prelude::*;

#[derive(Deserialize)]
pub struct ArchiveParams {
    year: Option<u16>,
    month: Option<u8>,
}

pub async fn show(Params(params): Params<ArchiveParams>) -> String {
    match params.year {
        Some(year) => format!("Archive for {year}, month {:?}", params.month),
        None => "All archives".to_owned(),
    }
}
```

参数只有一两个时也可以直接用元组，写法更简短，例如 `Params<(u16, Option<u8>)>` 对应 `/archive/{year}/{month?}`。

<a name="restricting-parameter-values"></a>
### 限制参数值

无法解析为目标类型的参数会直接返回 `404`，因此你选择的类型本身就是参数的校验约束。如果只希望接受固定集合中的值（例如商店的商品分类），可以将参数接收为枚举类型：

```rust
use laravel::prelude::*;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Category {
    Movies,
    Songs,
    Paintings,
}

pub async fn show(Params(category): Params<Category>) -> &'static str {
    match category {
        Category::Movies => "Movies",
        Category::Songs => "Songs",
        Category::Paintings => "Paintings",
    }
}
```

将该处理器绑定到 `/categories/{category}` 后，`/categories/songs` 会正常进入处理器，而 `/categories/podcasts` 则会返回 `404`。

<a name="records-in-route-parameters"></a>
### 路由参数中的模型绑定

当路由参数代表某个模型的主键（例如 `/posts/{post}` 中的文章 ID）时，可以直接在处理器参数中接收该[模型](models.md#route-model-binding)。在处理器运行之前，Laravel 会自动从数据库中查出该 ID 对应的模型并传入；如果不存在匹配的记录，则直接返回 `404` 响应，处理器不会执行：

```rust
use crate::models::Post;

pub async fn show(post: Post) -> String {
    post.title
}
```

如果希望通过其他字段（例如 `slug`）查找文章，只需在参数名后用冒号指定字段名，如 `/blog/{post:slug}`。有关使用非主键字段解析模型的更多内容，请参阅模型指南中的[自定义路由键名](models.md#customizing-the-key)一节。

如果需要在处理器参数之外（例如中间件中）获取绑定的模型，可以传入参数名调用 `request.model`：

```rust
let post: Post = request.model("post").await?;
```

处理器也可以同时接收模型和其他路由参数：将模型作为单独的参数，其他参数则通过 `Params` 接收。此时使用结构体最为合适，因为结构体只需列出你关心的额外参数，无需包含模型参数。例如针对路由 `/posts/{post}/comments/{sort}`：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[derive(Deserialize)]
pub struct CommentParams {
    sort: String,
}

pub async fn index(post: Post, Params(params): Params<CommentParams>) -> String {
    format!("Comments on {}, sorted by {}", post.title, params.sort)
}
```

<a name="routes-are-identified-by-their-handlers"></a>
## 链接到路由

在 Laravel 中，你通过注册路由时使用的处理器函数来生成路由链接。在处理器或中间件中，只需将处理器和参数传给 `route!` 或 `redirect!` 宏（两者均已包含在 [prelude](prelude.md) 中）：

```rust
let url = route!(users::show, 1)?; // http://localhost/users/1

let response = redirect!(users::show, 1);
```

你也可以直接传入模型实例来代替它的 ID。Laravel 会自动提取模型的路由键（默认为主键 ID，除非你[自定义了路由键](models.md#customizing-the-key)）：

```rust
let url = route!(posts::show, &post)?; // http://localhost/posts/42

let response = redirect!(posts::show, &post);
```

对于包含多个参数的路由，请按 URI 中参数出现的顺序传入，或者使用 `key = value` 按名称传入：

```rust
// http://localhost/posts/42/comments/7
let url = route!(comments::show, &post, &comment)?;
```

由于链接指向的是处理器而非硬编码的 URI 字符串，你可以随时修改路由的 URI 而无需改动任何生成链接的代码。如果你重命名或删除了某个处理器，编译器会立刻指出所有仍在引用它的 `route!` 和 `redirect!` 调用。

如果需要在[模板](templates.md#urls)中生成 URL，请向 `route` 函数传入处理器路径（写法与 `route:list` 输出一致），后跟路由参数：

```html
<a href="{{ route("posts::show", post) }}">{{ post.title }}</a>
```

有关生成 URL（包括附加查询字符串和创建签名 URL）的更多信息，请参阅 [URL 生成文档](urls.md)。

<a name="route-groups"></a>
## 路由组

路由组允许你为一组路由批量共享属性（如路径前缀或中间件），而无需在每条路由上重复声明。路由组还可以嵌套使用：内层路由组的路径前缀会拼接在外层前缀之后，且内层路由会依次执行内外两层的所有中间件。

<a name="prefixes"></a>
### 路径前缀

`prefix` 方法用于为路由组中的每条路由添加统一的 URI 前缀。例如，让所有后台管理路由都以 `/admin` 开头：

```rust
route.prefix("/admin").group(|route| {
    route.get("/users", admin::users::index); // 匹配 "/admin/users"...
});
```

<a name="middleware"></a>
### 中间件

若要为路由组中的所有路由分配[中间件](middleware.md)，请在 `group` 之前调用 `middleware`。你可以将其与其他路由组属性链式组合：

```rust
use laravel::auth::Authenticate;

route.prefix("/admin").middleware(Authenticate).group(|route| {
    route.get("/", admin::dashboard);
    route.get("/reports", admin::reports);
});
```

你也可以为单条路由单独附加中间件。在路由组内部，单条路由自身的中间件会在路由组中间件之后执行。下面的例子中，所有管理页面都要求用户已登录，而账单页面还额外要求邮箱已验证：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};

route.prefix("/admin").middleware(Authenticate).group(|route| {
    route.get("/", admin::dashboard);
    route.get("/billing", admin::billing).middleware(RequireVerifiedEmail);
});
```

有时路由组中的某一条路由需要跳过组内配置的某个中间件，此时可以在该路由上调用 `without_middleware`。例如，下面的状态页位于 `/admin` 下，但允许任何人访问：

```rust
route.prefix("/admin").middleware(Authenticate).group(|route| {
    route.get("/", admin::dashboard);
    route.get("/status", admin::status).without_middleware::<Authenticate>();
});
```

`without_middleware` 同样适用于排除 `web` 或 `api` 组中的中间件（例如 CSRF 防护），也可以直接调用在 `group` 之前以对整个路由组生效。详情请参阅中间件指南中的[排除中间件](middleware.md#excluding-middleware)一节。

<a name="domain-routing"></a>
### 子域名路由

使用 `domain` 可以将路由组限制在特定主机名下。域名中也可以捕获部分片段作为路由参数，例如在多租户应用中识别每个客户的专属子域名：

```rust
route.domain("admin.example.com").group(|route| {
    route.get("/dashboard", admin::dashboard);
});

route.domain("{account}.example.com").group(|route| {
    route.get("/users/{user}", users::show);
});
```

第二个路由组会匹配 `acme.example.com/users/42`。处理器会同时收到域名中的 `account` 参数和路径中的 `user` 参数，且域名参数排在前面：

```rust
use laravel::prelude::*;

pub async fn show(Params((account, user)): Params<(String, u64)>) -> String {
    format!("User {user} on the {account} account")
}
```

带域名限制的路由优先级高于不带域名限制的路由。在同样带有域名的路由中，先注册的路由优先匹配，因此请将具体的主机名注册在 `{account}.example.com` 这类通配模式之前。

> [!WARNING]
> 在生产环境中，Laravel 默认仅响应 `APP_URL` 所在主机及其子域名的请求。如果域名路由使用了其他域名（例如 `APP_URL` 为 `https://example.com`，而路由使用了 `example.org`），请将该域名添加到[受信任主机列表](middleware.md#trusting-hosts)中，否则 Laravel 会以 `400` 拒绝请求。

链接到这类域名路由时，请先传入域名参数，再传入路径参数：

```rust
let url = route!(users::show, "acme", 42)?; // http://acme.example.com/users/42
```

更多内容请参阅 URL 生成指南中的[域名参数](urls.md#domain-parameters)一节。

<a name="head-metadata"></a>
### Head 元数据

`with_head` 用于为单条路由或整个路由组设置 [Head 元数据](head.md)（例如页面标题）：

```rust
use laravel::head::{Head, Robots};

route.get("/", welcome::show).with_head(Head::new().title("Welcome"));

route.with_head(Head::new().robots(Robots::None)).prefix("/admin").group(|route| {
    route.get("/dashboard", admin::dashboard).with_head(Head::new().title("Dashboard"));
});
```

当单条路由与其所属路由组设置了同一个标签（如 `title`）时，路由自身的设置优先。处理器内部仍然可以通过调用 [`head::merge`](head.md) 为当前页面动态调整任意标签。

<a name="resource-routes"></a>
## 资源路由

大多数应用中的模型都需要一套标准的增删改查（CRUD）路由。例如，照片画廊需要列表页、上传表单页、单张照片详情页以及编辑和删除路由。为每个模型逐一注册这七条路由十分繁琐，因此 Laravel 允许你一次性批量注册。只需编写一个按标准动作命名的[处理器](handlers.md)模块，然后用 `resource!` 注册该模块：

```rust
use laravel::routing::resource;

use crate::http::handlers::photos;

pub fn routes(route: &mut Router) {
    resource!(photos);
}
```

`photos` 模块中每个与标准动作同名的公开函数都会自动获得对应的路由：

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/photos` | `photos::index` |
| `GET` | `/photos/create` | `photos::create` |
| `POST` | `/photos` | `photos::store` |
| `GET` | `/photos/{photo}` | `photos::show` |
| `GET` | `/photos/{photo}/edit` | `photos::edit` |
| `PUT`, `PATCH` | `/photos/{photo}` | `photos::update` |
| `DELETE` | `/photos/{photo}` | `photos::destroy` |

如果模块中没有定义 `create` 或 `edit`（例如 API 资源模块），则只会注册其余路由。

这些路由与普通路由完全相同，处理器可以直接将照片作为[模型](#records-in-route-parameters)接收。Laravel 会根据 `{photo}` 参数自动查找照片（找不到则返回 `404`），你也可以直接传入模型实例来生成路由链接：

```rust
// src/http/handlers/photos.rs
use crate::models::Photo;

pub async fn show(photo: Photo) -> String {
    photo.title
}
```

```rust
let url = route!(photos::show, &photo)?; // http://localhost/photos/42
```

资源名称取自模块名称，并将其中的下划线转为连字符，例如 `blog_posts` 生成的路由为 `/blog-posts/{blog_post}`。参数名则使用资源名称的单数形式，如 `photos` 对应 `{photo}`，`categories` 对应 `{category}`。

<a name="partial-resources"></a>
### 只注册部分操作

有时你只需要资源路由中的一部分操作。例如发票（Invoices）只能查看列表和详情，不能编辑，此时可以像写 `use` 声明那样只列出需要的动作。如果只需要排除少数几个动作，则使用 `except` 更为简短。下面的例子中，`photos` 注册了除 `create` 和 `edit` 表单之外的所有路由：

```rust
use laravel::routing::{Action, resource};

resource!(invoices::{index, show});
resource!(photos).except([Action::Create, Action::Edit]);
```

<a name="nested-resources"></a>
### 将资源嵌套在父级模块中

某些资源只有在隶属于另一个资源时才有意义。例如，画廊里的每条评论都发表在某张照片下：你会在 `/photos/42/comments` 列出第 42 张照片的所有评论，并在 `/photos/42/comments/7` 查看单条评论。要定义这种嵌套资源，只需将子资源的处理器放在父级模块的子模块中。例如在 `photos` 模块中声明 `src/http/handlers/photos/comments.rs`：

```rust
// src/http/handlers/photos.rs
pub mod comments;
```

然后注册该嵌套模块，Laravel 会自动结合两级模块名生成 URI：

```rust
resource!(photos::comments);
```

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/photos/{photo}/comments` | `photos::comments::index` |
| `GET` | `/photos/{photo}/comments/create` | `photos::comments::create` |
| `POST` | `/photos/{photo}/comments` | `photos::comments::store` |
| `GET` | `/photos/{photo}/comments/{comment}` | `photos::comments::show` |
| `GET` | `/photos/{photo}/comments/{comment}/edit` | `photos::comments::edit` |
| `PUT`, `PATCH` | `/photos/{photo}/comments/{comment}` | `photos::comments::update` |
| `DELETE` | `/photos/{photo}/comments/{comment}` | `photos::comments::destroy` |

处理器可以同时接收照片和评论模型。Laravel 会从 `{photo}` 解析照片，从 `{comment}` 解析评论：

```rust
// src/http/handlers/photos/comments.rs
use crate::models::{Comment, Photo};

pub async fn show(photo: Photo, comment: Comment) -> String {
    format!("{} on {}", comment.body, photo.title)
}
```

评论一旦创建，通常仅凭自身的 ID 就足以定位它，无需在 URL 中再带上照片 ID。如果希望使用更简短的浅层嵌套 URI，可以调用 `shallow`。此时，针对单条评论的路由会省略父级照片参数，而列表和创建评论的路由仍会保留它（因为需要知道评论属于哪张照片）：

```rust
resource!(photos::comments).shallow();
```

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/photos/{photo}/comments` | `photos::comments::index` |
| `GET` | `/photos/{photo}/comments/create` | `photos::comments::create` |
| `POST` | `/photos/{photo}/comments` | `photos::comments::store` |
| `GET` | `/comments/{comment}` | `photos::comments::show` |
| `GET` | `/comments/{comment}/edit` | `photos::comments::edit` |
| `PUT`, `PATCH` | `/comments/{comment}` | `photos::comments::update` |
| `DELETE` | `/comments/{comment}` | `photos::comments::destroy` |

并非每个存放处理器的文件夹都是父级资源。例如，如果你把后台管理页面放在 `src/http/handlers/admin/` 下，`resource!(admin::users)` 会把 `admin` 当作父级资源，从而生成 `/admin/{admin}/users`。由于 `admin` 并不是一个实际资源，此时应直接导入该模块，并通过[路由组前缀](#prefixes)添加 `/admin`：

```rust
use crate::http::handlers::admin::users;

route.prefix("/admin").group(|route| {
    resource!(users); // /admin/users, /admin/users/{user}, ...
});
```

<a name="single-resources"></a>
### 单数资源

有些资源并不是一个列表，而是唯一存在的单个实体。例如每位用户只有一个个人资料，因此 URI 中不需要 ID：`/profile` 显示当前登录用户的资料，`/profile/edit` 显示修改表单。要注册这种 URI 中不含 ID 的单数资源，请调用 `single`：

```rust
resource!(profile).single();
```

当 `profile` 模块包含 `show`、`edit` 和 `update` 处理器时，将注册以下路由：

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/profile` | `profile::show` |
| `GET` | `/profile/edit` | `profile::edit` |
| `PUT`, `PATCH` | `/profile` | `profile::update` |

单数资源支持除 `index` 之外的所有动作，因为它只有一个实例，无需列表页。

<a name="resource-middleware"></a>
### 为部分操作添加中间件

`resource!` 会返回资源路由集合，因此你可以用 `middleware` 为所有操作挂载[中间件](middleware.md)，也可以用 `middleware_for` 仅为特定操作挂载中间件，或用 `without_middleware_for` 让特定操作跳过组内中间件。下面的例子中，任何人都可以浏览照片，但只有已登录且邮箱已验证的用户才能上传、修改或删除照片：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};
use laravel::routing::{Action, resource};

route.middleware(Authenticate).group(|route| {
    resource!(photos)
        .middleware_for(
            [Action::Store, Action::Update, Action::Destroy],
            RequireVerifiedEmail,
        )
        .without_middleware_for::<Authenticate>([Action::Index, Action::Show]);
});
```

<a name="fallback-routes"></a>
## 兜底路由（Fallback）

在没有兜底路由的情况下，未匹配到任何路由的请求会返回 `404` 页面。使用 `fallback` 方法可以定义一个路由来统一处理这些未匹配的请求：

```rust
route.fallback(pages::not_found);
```

新应用默认的兜底路由 `async || laravel::abort(404)` 会使用 Inertia [错误页面](errors.md#error-pages)来渲染未知路径。定义在 `web` 路由文件中的兜底路由会像该文件中的其他路由一样运行 `web` 中间件组。兜底路由仅处理其所属路由组前缀下的 URI——例如，API 组的兜底路由仅处理 `/api/..`，而 Web 组的兜底路由则处理其余所有路径。

<a name="static-files"></a>
在请求到达兜底路由之前，如果 `public` 目录中存在对应的静态文件，Laravel 会优先提供该文件。

<a name="form-method-spoofing"></a>
## 表单方法伪造

HTML 表单只支持发送 `GET` 和 `POST` 请求。若要从表单发起 `PUT`、`PATCH` 或 `DELETE` 请求，请在表单中添加一个名为 `_method` 的隐藏字段，Laravel 会将其值识别为实际的请求方法：

```html
<form action="/posts/1" method="POST">
    <input type="hidden" name="_method" value="DELETE">
    {{ csrf_field() }}
</form>
```

在包含文件上传的表单中，请务必将 `_method` 放在文件输入控件之前。[Inertia](inertia.md) 和其他 JavaScript 客户端会直接发送真实的 `PUT`、`PATCH` 和 `DELETE` 请求，因此无需 `_method`。

<a name="accessing-the-current-route"></a>
## 访问当前路由

有时处理器之外的代码（例如仅针对部分页面生效的[中间件](middleware.md)）需要知道当前匹配了哪条路由。要从请求中读取域名或路径参数，可以调用 `request.route`，它会返回字符串形式的参数值，若路由不含该参数则返回 `None`：

```rust
if let Some(account) = request.route("account") {
    tracing::info!(account, "Serving an account page");
}
```

如果需要将参数解析为其他类型（如数字），请改用 `route_as`。与处理器的 `Params` 类似，当值无法转换为目标类型时，它会直接返回 `404`：

```rust
let user_id: u64 = request.route_as("user")?;
```

`current_route` 方法返回当前匹配的路由对象，而 `route_is` 用于判断当前路由是否由指定处理器处理：

```rust
if let Some(route) = request.current_route() {
    route.uri();     // "/users/{user}"
    route.handler(); // "app::http::handlers::users::show"
}

if request.route_is(users::show) {
    // ...
}
```

全局中间件在路由匹配之前运行，因此在全局中间件中 `current_route()` 返回 `None`；路由中间件和处理器中则可以正常获取匹配到的路由。

<a name="cors"></a>
## CORS 跨域

当其他域名的 JavaScript 调用你的应用时（例如单页应用调用 API），浏览器会先发送预检请求询问是否允许跨域。Laravel 会根据[配置](configuration.md)中的 `cors` 段自动为你响应这些跨域资源共享（CORS）请求。默认情况下，任何来源（Origin）都可以调用 `api/*` 下的路由。

若要自定义允许调用应用的来源和规则，请编辑 `src/config/cors.rs` [配置文件](configuration.md#config-files)。下面的示例增加了 `webhooks/*` 路径，仅允许 `https://app.example.com` 访问，并允许请求携带 Cookie：

```rust
// src/config/cors.rs
use laravel::config;
use laravel::config::cors::{Allowed, Cors};
use laravel::time::ToSpan;

#[config::section]
fn cors() -> Cors {
    Cors {
        paths: vec!["api/*".to_owned(), "webhooks/*".to_owned()],
        methods: Allowed::Any,
        origins: Allowed::only(["https://app.example.com"]),
        origin_patterns: Vec::new(),
        headers: Allowed::Any,
        exposed_headers: Vec::new(),
        max_age: Some(0.seconds().into()),
        credentials: true,
    }
}
```

| 字段 | 允许的内容 | 默认值 |
| --- | --- | --- |
| `paths` | 响应跨域请求的路径，`*` 为通配符 | `api/*` |
| `origins` | 允许调用应用的来源，`*` 为通配符：`https://*.example.com` | 任意 |
| `origin_patterns` | 用于匹配其他来源的正则表达式：`OriginPattern::new(r"https://pr-\d+\.preview\.dev")` | 无 |
| `methods` | 允许使用的 HTTP 方法 | 任意 |
| `headers` | 允许客户端发送的请求头 | 任意 |
| `exposed_headers` | 允许客户端 JavaScript 读取的响应头 | 无 |
| `max_age` | 浏览器缓存预检请求结果的时长 | 无 |
| `credentials` | 是否允许请求携带 Cookie | `false` |

<a name="the-health-route"></a>
## 健康检查路由

你的应用会在 `/up` 路径响应来自负载均衡器和在线状态监控服务的健康检查请求，该路径在 `src/app.rs` 中配置：

```rust
.with_routing(|routing, _| {
    routing
        .web(routes::web::routes)
        .api(routes::api::routes)
        .health("/up");
})
```

应用启动引导成功后，该路由返回 `200`；若启动失败（例如某个扩展包的启动检查未通过），则返回 `503`。它在所有中间件之前运行，因此即使通过 IP 地址直接探测也能正常响应。

健康检查路由默认不检测数据库连通性。如果你希望数据库不可用时应用拒绝启动并提供服务，请在 `src/app.rs` 的 `booted` 回调中执行一次数据库查询；若查询失败，应用将终止启动：

```rust
use laravel::db;

Application::configure()
    .booted(async |_| {
        db::query!("SELECT 1").statement().await?;

        Ok(())
    })
```
