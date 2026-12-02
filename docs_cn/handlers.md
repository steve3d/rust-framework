# 处理器（Handlers）

- [简介](#introduction)
- [编写处理器](#writing-handlers)
    - [基础处理器](#basic-handlers)
    - [处理器与路由](#handlers-and-routes)
- [处理器参数](#handler-arguments)
    - [当函数无法处理请求时](#when-a-function-cant-handle-requests)

<a name="introduction"></a>
## 简介

与其把所有请求处理逻辑都写成路由文件里的闭包，不如将它们组织在处理器（Handlers）中。处理器是一个负责处理请求的异步函数，相关的处理器通常集中存放在同一个模块里。例如，`posts` 模块可以包含用于列出、查看和创建博客文章的处理器。应用中的这些模块存放在 `src/http/handlers` 目录下。

<a name="writing-handlers"></a>
## 编写处理器

<a name="basic-handlers"></a>
### 基础处理器

处理器通过参数声明它需要的数据，并返回一个[响应](responses.md)。例如，下面是在 `src/http/handlers/posts.rs` 中定义的 `posts` 模块，其中 `index` 列出所有文章，`show` 展示单篇文章，`store` 根据提交的表单创建新文章：

```rust
use laravel::inertia::{self, Page, props};
use laravel::model::create;
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn index() -> laravel::Result<Page> {
    let posts = Post::all().await?;

    Ok(inertia::render("Posts/Index", props! { posts }))
}

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}

pub async fn store(Valid(input): Valid<NewPost>) -> laravel::Result<Redirect> {
    let post = create!(Post { ..input }).await?;

    Ok(redirect!(show, &post))
}
```

每个处理器只接收它实际需要的参数，Laravel 会在请求到达时自动提供这些参数：

- `show` 接收[路由 URI 对应的文章模型](models.md#route-model-binding)，例如 `/posts/42` 对应 ID 为 42 的文章。如果不存在该 ID 的文章，Laravel 会直接返回 `404` 页面，`show` 根本不会运行。
- `store` 接收经过[验证](validation.md)的表单输入。如果输入不合法，Laravel 会将用户重定向回表单并附带错误信息；验证通过后，`store` 才会创建文章并重定向到新文章页面。

每个处理器都返回 `laravel::Result`，因此内部可以直接使用 `?` 向上传播错误。当处理器返回错误时，Laravel 会自动将错误[渲染](errors.md)为响应（例如错误页面）。

编写完处理器模块后，请在 `src/http/handlers/mod.rs` 中声明它，以便路由文件引用其中的处理器：

```rust
pub mod posts;
```

<a name="handlers-and-routes"></a>
### 处理器与路由

编写好处理器后，在路由文件（如 `src/routes/web.rs`）中将路由指向它。当请求匹配路由的 URI 时，Laravel 会根据请求构建处理器的参数并调用该处理器：

```rust
use laravel::prelude::*;

use crate::http::handlers::posts;

pub fn routes(route: &mut Router) {
    route.get("/posts", posts::index);
    route.get("/posts/{post}", posts::show);
    route.post("/posts", posts::store);
}
```

由于每条路由都由其处理器唯一标识，你可以直接通过处理器名称来生成路由链接。例如，`route!(posts::show, &post)?` 会返回该文章的 URL，如 `http://example.com/posts/42`。更多内容请参阅路由指南中的[链接到路由](routing.md#routes-are-identified-by-their-handlers)一节。

有些处理器只允许特定用户访问，例如只有登录用户才能创建文章。若要在处理器运行前校验请求，请为该路由挂载[中间件](middleware.md)。例如，`Authenticate` 会将未登录的访客重定向到登录页：

```rust
use laravel::auth::Authenticate;

route.post("/posts", posts::store).middleware(Authenticate);
```

许多模块都包含相同的一组标准处理器：`index`、`create`、`store`、`show`、`edit`、`update` 和 `destroy`，分别用于列表、创建表单、保存、详情、编辑表单、更新和删除模型。你不必逐一注册这些路由，可以使用 `resource!(posts)` 一次性完成注册。详情请参阅路由指南中的[资源路由](routing.md#resource-routes)一节。

<a name="handler-arguments"></a>
## 处理器参数

处理器可以接收任意数量的参数。每个参数都是一个提取器（Extractor）：即 Laravel 在调用处理器之前从请求中构建出来的类型。如果 Laravel 无法构建某个参数，它会直接返回响应而不再调用处理器——例如文章不存在时返回 `404`，输入无效时重定向回表单。

以下是处理器最常使用的参数类型：

| 参数 | 含义 |
| --- | --- |
| 模型类型（如 `Post`） | 根据同名[路由参数](models.md#route-model-binding)查询到的模型实例。 |
| `Authenticated<User>` | [当前已登录用户](authentication.md#retrieving-the-logged-in-user)。未登录访客会被重定向到登录页。 |
| `Auth<User>` | [认证状态](authentication.md)对象，用于执行登录、登出，以及服务同时面向访客的页面。 |
| `Valid<T>` | 经过[验证](validation.md)并解析为 `T` 的请求输入。 |
| `Query<T>` | 解析为 `#[laravel::query]` 结构体 `T` 的[查询字符串](requests.md#query-string-input)。 |
| `Request` | [请求对象](requests.md)，可读取输入，通过 `request.session()` 访问 [Session](session.md)，通过 `request.user()` 获取已登录用户。 |
| `Session` | 当前请求的 [Session 会话](session.md)（适用于 `web` 中间件组下的路由）。 |
| `Params<T>` | [路由参数](routing.md#route-parameters)。 |
| `Inject<T>` | 从服务容器注入的[服务](container.md)。 |
| `Section<T>` | 你的[自定义配置段](configuration.md#your-own-config-sections)。 |
| `Inertia` | 当前请求的 [Inertia](inertia.md) 状态，用于设置 `inertia::render` 之外的页面选项。 |

`Valid<T>` 和 `Request` 都会消费请求体（Request Body），而请求体只能被读取一次。因此，一个处理器最多只能接收其中之一，且它必须作为处理器的最后一个参数。例如，下面的处理器用于更新当前登录用户的个人资料，它把用户参数放在前面，把经过验证的表单放在最后：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::User;

#[laravel::input(fills = User)]
#[validate(authenticated)]
pub struct EditProfile {
    #[validate(required, max_length(255))]
    pub name: String,
}

pub async fn update(
    Authenticated(mut user): Authenticated<User>,
    Valid(input): Valid<EditProfile>,
) -> laravel::Result<Redirect> {
    update!(user { ..input }).await?;

    Ok(Redirect::back())
}
```

处理器也可以接收任何 Axum 原生提取器。不过，请优先使用 Laravel 的 `Query<T>` 和 `Valid<T>`，而不是 Axum 的 `Query` 和 `Form` 提取器。当输入无效时，Axum 的 `Query` 和 `Form` 只会返回纯文本响应并绕过应用的[错误处理](errors.md)，导致用户看不到具体的字段错误。而使用 Laravel 的 `Query<T>`、`Valid<T>` 和 `Request::parse` 时，表单提交会在重定向后带回错误信息，JSON 客户端会收到结构化的 JSON 错误，查询结构体也能优雅地丢弃不合法的可选过滤参数。

<a name="when-a-function-cant-handle-requests"></a>
### 当函数无法处理请求时

如果路由指定的处理器接收了 Laravel 无法构建的参数，或者参数顺序有误，路由注册处会在编译时报错：“this function can't handle requests”。最常见的原因是把读取请求体的参数（如 `Request`）放在了其他参数之前。由于默认报错不会指出具体是哪个参数出了问题，可以在处理器上添加 `#[debug_handler]` 来定位：

```rust
use laravel::prelude::*;
use laravel::routing::debug_handler;

#[debug_handler]
pub async fn update(request: Request, session: Session) -> Redirect {
    // 保存表单后重定向...
    todo!()
}
```

加上 `#[debug_handler]` 后，编译器会明确指向 `Request`，提示它不能出现在最后一个参数之前。只需将 `request` 移到 `session` 之后即可修复。你可以将 `#[debug_handler]` 保留在代码中，因为它只会在编译期增加检查。
