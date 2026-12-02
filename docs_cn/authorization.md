# 用户授权

- [简介](#introduction)
- [编写授权策略](#writing-policies)
    - [策略响应](#denying-with-a-message)
    - [不涉及模型记录的权限](#abilities-without-a-record)
    - [未登录访客](#guests)
    - [为管理员放行所有操作](#before)
    - [异步权限检查](#asynchronous-checks)
- [检查权限](#checking-abilities)
    - [通过 Auth 或 Request 授权](#checking-the-current-user)
    - [传递更多参数](#passing-more-arguments)
    - [在表单验证中授权](#authorizing-a-form)
    - [针对非用户类型的授权](#checking-types-other-than-users)
- [向前端共享权限](#sharing-abilities-with-the-frontend)
    - [在视图中](#sharing-abilities-in-views)
    - [在 Inertia 中](#sharing-abilities-with-inertia)
- [测试](#testing)

<a name="introduction"></a>
## 简介

[用户认证](authentication.md)负责识别当前用户是谁，而用户授权（Authorization）则决定该用户被允许执行哪些操作。例如在博客应用中，任何用户都可以阅读已发布的文章，但只有作者本人才能编辑或删除它。

Laravel 将授权规则组织在策略（Policies）中。每个策略都是一个结构体，其方法定义了针对特定模型或资源的各项权限（如 `update` 或 `delete`）。由于在检查权限时直接传入策略方法本身，拼写错误或模型类型不匹配会在编译期直接被捕获：

```rust
user.authorize(PostPolicy::update, &post).await?;
```

<a name="writing-policies"></a>
## 编写授权策略

在以模型命名的单元结构体上，使用 `#[policy]` 标注一个 `impl` 块即可定义策略。每个方法首先接收用户，随后接收目标模型（如适用），并返回是否允许该操作。

例如，假设每个 `Post` 模型都存储了作者的 `user_id`。下面这个策略（可放在 `src/policies/post.rs`，或直接放在 `src/models/post.rs` 的模型旁边）仅允许作者本人更新或删除文章：

```rust
use laravel::auth::policy;

use crate::models::{Post, User};

pub struct PostPolicy;

#[policy]
impl PostPolicy {
    pub fn update(user: &User, post: &Post) -> bool {
        user.id == post.user_id
    }

    pub fn delete(user: &User, post: &Post) -> bool {
        user.id == post.user_id
    }
}
```

如果你将策略与模型一起定义在 `src/models/post.rs` 中，请从 `src/models/mod.rs` 重导出它：

```rust
// src/models/mod.rs
mod post;
mod user;

pub use post::{Post, PostFactory, PostPolicy};
pub use user::{User, UserFactory};
```

如果你更喜欢将策略集中放在 `src/policies` 目录中，请在 `src/lib.rs` 中声明 `policies` 模块（如[添加自定义模块](structure.md#adding-your-own-modules)所述），并从 `src/policies/mod.rs` 重导出每个策略：

```rust
// src/lib.rs
pub mod policies;

// src/policies/mod.rs
mod post;

pub use post::PostPolicy;
```

请按所允许的操作为每个方法命名。常用命名包括 `view_any`、`view`、`create`、`update`、`delete`、`restore` 和 `force_delete`，不过你也可以根据应用需要添加任何自定义权限名。

由于 `#[policy]` 会把块内的所有函数都当作权限方法处理，请将共用的辅助函数放在另一个不带 `#[policy]` 的 `impl` 块中：

```rust
#[policy]
impl PostPolicy {
    pub fn update(user: &User, post: &Post) -> bool {
        Self::owns(user, post)
    }

    pub fn delete(user: &User, post: &Post) -> bool {
        Self::owns(user, post)
    }
}

impl PostPolicy {
    fn owns(user: &User, post: &Post) -> bool {
        user.id == post.user_id
    }
}
```

<a name="denying-with-a-message"></a>
### 策略响应

策略方法返回 `false` 时会以 `403` 状态码和默认消息 `"This action is unauthorized."` 拒绝操作。如果想返回自定义的拒绝消息，请返回使用 `Access::allow()` 和 `Access::deny(..)` 构造的 `Access` 响应：

```rust
use laravel::auth::{Access, policy};

#[policy]
impl PostPolicy {
    pub fn update(user: &User, post: &Post) -> Access {
        if user.id == post.user_id {
            Access::allow()
        } else {
            Access::deny("You do not own this post.")
        }
    }
}
```

如果你希望向无权访问的用户隐藏某条记录是否存在（例如其他团队的私有项目），请返回 `Access::deny_as_not_found()`，它会返回 `404` 而非 `403`：

```rust
#[policy]
impl ProjectPolicy {
    pub fn view(user: &User, project: &Project) -> Access {
        if user.team_id == project.team_id {
            Access::allow()
        } else {
            Access::deny_as_not_found()
        }
    }
}
```

如果需要使用其他 HTTP 状态码，请调用 `Access::deny_with_status(..)`，它会返回该状态码及其标准原因短语：

```rust
Access::deny_with_status(401)
```

<a name="abilities-without-a-record"></a>
### 不涉及模型记录的权限

有些权限尚不涉及具体记录（例如创建文章）。这类方法只需接收用户参数。下面的方法允许已验证邮箱的用户创建文章：

```rust
#[policy]
impl PostPolicy {
    pub fn create(user: &User) -> bool {
        user.email_verified_at.is_some()
    }

    // ...
}
```

不涉及特定模型的权限（例如查看管理后台仪表盘）可以放在单独的策略中。例如，假设用户模型有一个 `is_admin` 列：

```rust
use laravel::auth::policy;

use crate::models::User;

pub struct AdminPolicy;

#[policy]
impl AdminPolicy {
    pub fn view_dashboard(user: &User) -> bool {
        user.is_admin
    }
}
```

<a name="guests"></a>
### 未登录访客

默认情况下，接收 `&User` 参数的策略方法会直接拒绝未登录访客而不执行方法体。若要显式评估访客权限，请将参数类型写为 `Option<&User>`，未认证的访客会收到 `None`。例如，假设文章有一个 `published` 列，任何人都可查看已发布的文章，而只有作者才能查看草稿：

```rust
#[policy]
impl PostPolicy {
    pub fn view(user: Option<&User>, post: &Post) -> bool {
        post.published || user.is_some_and(|user| user.id == post.user_id)
    }

    // ...
}
```

<a name="before"></a>
### 为管理员放行所有操作

有时管理员被允许执行策略涵盖的所有操作。与其在每个方法里重复检查 `is_admin`，不如添加一个 `before` 方法。它接收用户并返回 `Option<bool>`：

```rust
#[policy]
impl PostPolicy {
    fn before(user: &User) -> Option<bool> {
        user.is_admin.then_some(true)
    }

    // ...
}
```

`before` 方法会在策略中的其他所有方法执行之前自动运行：

- 返回 `Some(true)` 会立即授予权限，不再运行目标权限方法。
- 返回 `Some(false)` 会立即拒绝权限。
- 返回 `None` 则继续交由目标权限方法（如 `update` 或 `delete`）自行判断。

由于 `before` 接收 `&User`，因此对未登录访客会自动跳过，从而让接收 `Option<&User>` 的访客可访问方法能够正常评估访客权限。

如果 `before` 需要知道当前正在评估的是哪项权限（例如允许管理员执行除永久删除文章外的所有操作），可以接收方法名作为第二个 `&str` 参数：

```rust
#[policy]
impl PostPolicy {
    fn before(user: &User, ability: &str) -> Option<bool> {
        if ability == "force_delete" {
            return None;
        }

        user.is_admin.then_some(true)
    }

    // ...
}
```

<a name="asynchronous-checks"></a>
### 异步权限检查

当权限校验需要查询数据库时，可以将策略方法声明为 `async` 并返回 `laravel::Result`。例如，下面这个策略只允许作者删除尚无评论的文章：

```rust
use laravel::auth::{Access, policy};

use crate::models::{Comment, Post, User};

#[policy]
impl PostPolicy {
    pub async fn delete(user: &User, post: &Post) -> laravel::Result<Access> {
        if user.id != post.user_id {
            return Ok(Access::deny("You do not own this post."));
        }

        if Comment::query().filter(Comment::post_id.eq(post.id)).exists().await? {
            return Ok(Access::deny("You can't delete a post with comments."));
        }

        Ok(Access::allow())
    }

    // ...
}
```

如果异步策略方法返回 `Err`（例如数据库查询失败），Laravel 会以 `500` 服务端错误中止请求，而不会将其当作授权拒绝处理。

<a name="checking-abilities"></a>
## 检查权限

定义好策略后，可以在处理器中对用户类型调用 `authorize` 或 `can` 来检查权限，依次传入策略方法和其余参数。

在处理器中，使用 `Authenticated<User>` 提取已登录用户，并通过[路由模型绑定](models.md#route-model-binding)解析目标模型：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn edit(
    user: Authenticated<User>,
    post: Post,
) -> laravel::Result<Page> {
    user.authorize(PostPolicy::update, &post).await?;

    Ok(inertia::render("Posts/Edit", props! { "post" => &post }))
}

pub async fn show(
    user: Authenticated<User>,
    post: Post,
) -> laravel::Result<Page> {
    let can_delete = user.can(PostPolicy::delete, &post).await?;

    Ok(inertia::render("Posts/Show", props! { "post" => &post, "canDelete" => can_delete }))
}
```

权限被拒绝时，`authorize` 会返回错误，配合 `?` 即可直接以[配置的状态码和消息](#denying-with-a-message)中止处理器；而 `can` 则返回 `bool`，方便你自行编写分支逻辑。

这两个方法均来自[预导入（prelude）](prelude.md)引入的 `Authorizable` trait，框架会自动为每个 `Authenticatable` 模型实现它。

对于不接收模型或额外参数的权限（如 `PostPolicy::create`），请将 `()` 作为第二个参数传入：

```rust
pub async fn create(user: Authenticated<User>) -> laravel::Result<Page> {
    user.authorize(PostPolicy::create, ()).await?;

    Ok(inertia::render("Posts/Create", props! {}))
}
```

<a name="checking-the-current-user"></a>
### 通过 Auth 或 Request 授权

当路由同时向访客和已登录用户开放时，可以对 `Auth<User>` 或 `Request` 调用 `can` 或 `authorize`：

```rust
use laravel::auth::Auth;
use laravel::inertia::Page;
use laravel::prelude::*;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn show(auth: Auth<User>, post: Post) -> laravel::Result<Page> {
    auth.authorize(PostPolicy::view, &post).await?;

    // ...
}

pub async fn create(request: Request) -> laravel::Result<Page> {
    request.authorize(PostPolicy::create, ()).await?;

    // ...
}
```

除非策略方法接收 [`Option<&User>`](#guests)，否则未登录访客调用 `authorize` 会收到 `403`，调用 `can` 会返回 `false`。

<a name="passing-more-arguments"></a>
### 传递更多参数

当授权决策依赖多个模型时，策略方法在用户之后最多可再接收三个额外参数。例如，假设只有当目标 `Category` 未被锁定时，作者才能将文章移动到该分类下：

```rust
use laravel::auth::policy;

use crate::models::{Category, Post, User};

#[policy]
impl PostPolicy {
    pub fn move_to(user: &User, post: &Post, category: &Category) -> bool {
        user.id == post.user_id && !category.locked
    }

    // ...
}
```

传入两到三个参数时，请按方法定义的顺序组成元组传入：

```rust
user.authorize(PostPolicy::move_to, (&post, &category)).await?;
```

<a name="authorizing-a-form"></a>
### 在表单验证中授权

[表单结构体](validation.md#authorizing-the-request)可以使用 `#[validate(authorize(..))]` 自动对传入请求进行授权，从而免去在处理器中手动调用 `authorize`。当策略方法需要接收模型时（例如 `/posts/{post}` 路由上的 `Post`），传入 `route("post")` 即可自动解析该路由参数并传给策略：

```rust
use laravel::prelude::*;

use crate::models::Post;
use crate::policies::post::PostPolicy;

#[laravel::input]
#[validate(authorize(PostPolicy::update, route("post")))]
pub struct UpdatePost {
    #[validate(required, max_length(255))]
    title: String,
}

pub async fn update(post: Post, Valid(input): Valid<UpdatePost>) -> laravel::Result<Redirect> {
    // 只有有权更新文章的用户才能到达这里，且 title 已通过验证...

    Ok(Redirect::back())
}
```

`Valid<UpdatePost>` 会在验证输入之前先为当前用户检查 `PostPolicy::update`。无权更新文章的用户会直接收到授权拒绝响应，而不会看到验证错误。

对于不涉及模型记录的权限，只需省略参数即可，如 `#[validate(authorize(PostPolicy::create))]`。若需要多个记录，按方法签名顺序列出即可，如 `authorize(PostPolicy::move_to, route("post"), route("category"))`。

<a name="checking-types-other-than-users"></a>
### 针对非用户类型的授权

策略也可以针对用户以外的类型判断权限，例如根据团队套餐限制项目数量的 `Team`。只需为该类型写一个空的 `impl Authorizable for Team {}`，并在策略方法中将该类型作为第一个参数：

```rust
use laravel::auth::{Authorizable, policy};

use crate::models::Team;

impl Authorizable for Team {}

pub struct ProjectPolicy;

#[policy]
impl ProjectPolicy {
    pub fn create(team: &Team) -> bool {
        team.projects_count < team.project_limit
    }
}
```

随后就可以像检查用户一样检查团队，例如在 `/teams/{team}/projects` 路由的处理器中：

```rust
pub async fn store(team: Team) -> laravel::Result<Redirect> {
    team.authorize(ProjectPolicy::create, ()).await?;

    // ...
}
```

同一个策略中的每个方法都必须以相同的类型作为第一个参数。若需要同时检查用户和团队的权限，请为它们各自编写策略。

<a name="sharing-abilities-with-the-frontend"></a>
## 向前端共享权限

页面通常需要知道用户有哪些操作权限，以便向无权编辑的用户隐藏 **Edit** 按钮。请在服务端检查权限，并将结果传递给视图或 Inertia 页面。

<a name="sharing-abilities-in-views"></a>
### 在视图中

对于服务端渲染的[视图](views.md)，在处理器中计算好权限并通过 `data!` 传入：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn show(user: Authenticated<User>, post: Post) -> laravel::Result<View> {
    let can = data! {
        update => user.can(PostPolicy::update, &post).await?,
        delete => user.can(PostPolicy::delete, &post).await?,
    };

    Ok(view("posts.show", data! { post, can }))
}
```

然后在模板中根据这些布尔值条件渲染：

```html
{% if can.update %}
    <a href="/posts/{{ post.id }}/edit">Edit</a>
{% endif %}
```

对于所有模板都需要用到的权限，可以在中间件中通过 [`laravel::view::share`](views.md#sharing-data-with-all-views) 为当前请求共享它们。

<a name="sharing-abilities-with-inertia"></a>
### 在 Inertia 中

使用 [Inertia](inertia.md) 时，将检查结果作为 props 传递：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde_json::json;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn show(
    user: Authenticated<User>,
    post: Post,
) -> laravel::Result<Page> {
    let can = json!({
        "update": user.can(PostPolicy::update, &post).await?,
        "delete": user.can(PostPolicy::delete, &post).await?,
    });

    Ok(inertia::render("Posts/Show", props! { "post" => &post, "can" => can }))
}
```

对于每个页面都需要用到的权限（例如用户是否可以创建文章），请在 `src/http/middleware` 中的 Inertia 中间件 [`share`](inertia.md#shared-data) 方法里返回它们：

```rust
use laravel::http::Request;
use laravel::inertia::{self, Props, props};
use serde_json::json;

use crate::models::User;
use crate::policies::post::PostPolicy;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;

        Ok(props! {
            auth => json!({
                "user": user,
                "permissions": {
                    "post": { "create": request.can(PostPolicy::create, ()).await? },
                },
            }),
        })
    }
}
```

隐藏前端按钮并不能真正保护后端接口，因此执行操作的处理器本身依然必须调用 `authorize`。

<a name="testing"></a>
## 测试

要测试处理器的授权逻辑，可以使用 [`acting_as`](authentication.md#testing) 以不同用户的身份发送请求并检查响应：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn only_the_author_may_update_a_post(app: Application) -> laravel::Result<()> {
    let author = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let other = create!(User {
        name: "Abigail",
        email: "abigail@laravel.com",
        password: "password",
    })
    .await?;

    let post = create!(Post { user_id: author.id, title: "Hello", published: true }).await?;

    app.put(format!("/posts/{}", post.id))
        .acting_as(&other)
        .json(json!({ "title": "Goodbye" }))
        .await
        .assert_forbidden()
        .assert_json_path("message", "You do not own this post.");

    app.put(format!("/posts/{}", post.id))
        .acting_as(&author)
        .json(json!({ "title": "Goodbye" }))
        .await
        .assert_redirect();

    Ok(())
}
```

由于策略方法本身就是普通函数，单元测试也可以直接用测试中构造的模型记录来调用它们（如 `PostPolicy::update(&user, &post)`）。直接调用时，`before` 同样会正常运行。
