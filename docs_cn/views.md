# 视图

- [简介](#introduction)
- [创建与渲染视图](#creating-and-rendering-views)
    - [嵌套视图目录](#nested-view-directories)
    - [判断视图是否存在](#determining-if-a-view-exists)
    - [将视图渲染为字符串](#rendering-a-view-to-a-string)
- [向视图传递数据](#passing-data-to-views)
    - [向所有视图共享数据](#sharing-data-with-all-views)
    - [传递 HTML 标记](#passing-markup)
- [渲染片段](#rendering-fragments)
- [重载与部署视图](#reloading-views)
- [来自扩展包的视图](#views-from-packages)
- [其他模板引擎](#other-template-engines)
- [测试视图](#testing-views)

<a name="introduction"></a>
## 简介

在路由处理器中直接把整篇 HTML 文档当作字符串返回并不现实。视图（Views）将 HTML 拆分为 `resources/views` 下的独立文件，让处理器只需专注于加载页面所需的数据。

Laravel 的视图是采用 [Jinja](https://jinja.palletsprojects.com) 语法编写的[模板](templates.md)，输出的所有值都会自动进行 HTML 转义。例如，位于 `resources/views/greeting.html` 的简单问候视图如下：

```html
<!-- resources/views/greeting.html -->

<html>
    <body>
        <h1>Hello, {{ name }}</h1>
    </body>
</html>
```

新建的 Laravel 应用主要使用 [Inertia](inertia.md) 和 React 构建界面，这是交互式 Web 应用的最佳选择。不过，当你需要服务端渲染的 HTML 页面（包括配合 [HTMX](https://htmx.org) 等工具），以及用于 Inertia 的[根视图](inertia.md#the-root-view)和 HTML [邮件](mail.md)时，视图依然非常实用。

> [!NOTE]
> 想了解循环、布局、过滤器和组件等模板语法细节？请参阅[模板指南](templates.md)。

<a name="creating-and-rendering-views"></a>
## 创建与渲染视图

要创建视图，只需在 `resources/views` 中放置一个 `.html` 文件，然后在处理器中使用 `view` 函数返回它：

```rust
use laravel::prelude::*;
use laravel::view::View;

pub async fn show() -> View {
    view("greeting", data! { name => "James" })
}
```

第一个参数是视图名称（即它在 `resources/views` 中去掉 `.html` 扩展名后的路径），第二个参数是要传递给模板的数据。如果视图不需要任何数据，传入 `()` 即可，例如 `view("about", ())`。

如果视图不存在，或者引用了未传入的变量，Laravel 会返回 `500` 错误。在[调试模式](errors.md#debug-mode)下，错误页面会直接定位到模板的文件和行号。

对于不需要处理器逻辑或专属数据的静态页面，可以直接使用 [`route.view("/about", "about")`](routing.md#view-and-inertia-routes) 注册路由。

<a name="nested-view-directories"></a>
### 嵌套视图目录

视图可以存放在 `resources/views` 的子目录中。使用“点”表示法引用嵌套视图，例如 `resources/views/admin/profile.html` 写作 `admin.profile`：

```rust
view("admin.profile", data! { name => "Taylor" })
```

模板内部引用其他嵌套视图时也使用相同的点表示法，例如 `{% extends "layouts.app" %}`。

<a name="determining-if-a-view-exists"></a>
### 判断视图是否存在

若要在渲染前检查某个视图是否存在，可以调用 `laravel::view::exists`。它会同时检查应用自身的视图以及[扩展包](#views-from-packages)注册的视图：

```rust
if laravel::view::exists("admin.profile") {
    // ...
}
```

<a name="rendering-a-view-to-a-string"></a>
### 将视图渲染为字符串

有时你需要获取视图渲染后的 HTML 字符串，而不是直接作为 HTTP 响应返回（例如将生成的报表保存到[文件存储](filesystem.md)中）。调用 `render()` 会生成 `Html` 值，再调用 `into_string()` 即可转为 `String`：

```rust
use laravel::prelude::*;
use laravel::storage;

pub async fn store() -> laravel::Result<Redirect> {
    let html = view("reports.summary", data! { month => "October", orders => 42 }).render()?;

    storage::put("reports/october.html", html.into_string()).await?;

    Ok(Redirect::to("/reports"))
}
```

<a name="passing-data-to-views"></a>
## 向视图传递数据

使用 `data!` 宏向视图传递变量。直接列出局部变量名会以同名键传递，使用 `name => value` 则可指定自定义键名。每个条目都会成为模板中的变量，因此下面的视图可以遍历 `users` 并渲染 `{{ title }}`：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::User;

pub async fn index() -> laravel::Result<View> {
    let users = User::all().await?;

    Ok(view("users.index", data! { users, title => "Users" }))
}
```

你也可以直接传入任何派生了 `Serialize` 的结构体，结构体的每个字段都会成为模板变量。当多个处理器渲染同一个视图时，定义结构体尤其有用，因为编译器会校验每个处理器是否都提供了所有必需字段：

```rust
#[derive(Serialize)]
struct UserList {
    title: &'static str,
    users: Vec<User>,
}

pub async fn index() -> laravel::Result<View> {
    let users = User::all().await?;

    Ok(view("users.index", UserList { title: "Users", users }))
}
```

<a name="sharing-data-with-all-views"></a>
### 向所有视图共享数据

如果应用中的每个视图都需要同一个值（例如客服邮箱地址），可以在 `src/app.rs` 的 `with_views` 中全局共享：

```rust
use laravel::foundation::ApplicationBuilder;
use laravel::prelude::*;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        // ...
        .with_views(|views, config| {
            views.share("support_email", config.mail.from.email());
        })
}
```

扩展包也可以在其服务提供者的 `register` 方法中调用 `app.views().share(...)` 来向所有视图共享数据。

对于每次请求都会变化的数据（例如当前登录用户），请在[中间件](middleware.md)中调用 `laravel::view::share`。只有在该请求期间渲染的视图才会收到这个共享值：

```rust
use laravel::http::{Next, Request, Response, middleware};

use crate::models::User;

#[middleware]
pub async fn share_user(request: Request, next: Next) -> laravel::Result<Response> {
    let user: Option<User> = request.user().await?;

    laravel::view::share("user", user);

    Ok(next.run(request).await)
}
```

当多个地方定义了同名变量时，Laravel 的优先级顺序为：直接传给 `view(...)` 的数据 > 当前请求共享的数据 > 全局共享给所有视图的数据。

<a name="passing-markup"></a>
### 传递 HTML 标记

由于模板会自动转义输出的所有值，在处理器中构造的原始 HTML 默认会显示为纯文本。如果你确实需要渲染受信任的 HTML 标记（例如使用 [`markdown`](https://docs.rs/markdown) crate 从 Markdown 转换而来的文章正文），请用 `Html::raw` 包裹后通过 `with_html` 传递：

```rust
use laravel::prelude::*;
use laravel::view::{Html, View};

use crate::models::Post;

pub async fn show(post: Post) -> View {
    let body = Html::raw(markdown::to_html(&post.body));

    view("posts.show", data! { post }).with_html("body", body)
}
```

`markdown::to_html` 会转义 Markdown 输入中夹带的原始 HTML，因此即使用于用户编写的文章，这个示例也是安全的。

> [!WARNING]
> 切勿在未先转义或净化的情况下将不可信的用户输入直接传给 `Html::raw`。未转义的 HTML 会被原样渲染，从而引发跨站脚本（XSS）攻击。

<a name="rendering-fragments"></a>
## 渲染片段

有时请求只需要更新页面中的某一部分（例如在用户输入时实时更新搜索结果列表）。你无需在第二个模板中复制标记，只需渲染现有视图中的单个命名块（block）即可。例如，下面这个视图将列表包裹在一个 `results` 块中：

```html
<!-- resources/views/users/index.html -->

{% extends "layouts.app" %}

{% block content %}
    <form method="GET" action="/users">
        <input type="search" name="q">
        <button type="submit">Search</button>
    </form>

    <ul id="results">
        {% block results %}
            {% for user in users %}
                <li>{{ user.name }}</li>
            {% endfor %}
        {% endblock %}
    </ul>
{% endblock %}
```

在 `View` 上调用 `fragment` 即可只渲染 `results` 块：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::User;

#[laravel::query]
pub struct Search {
    #[default]
    q: String,
    fragment: Option<String>,
}

pub async fn results(Query(search): Query<Search>) -> laravel::Result<View> {
    let users = User::query().filter(User::name.contains(&search.q)).get().await?;

    Ok(view("users.index", data! { users }).fragment("results"))
}
```

如果单个处理器同时服务于整页加载和局部更新，可以调用 `fragment_if`，仅在条件为真时渲染该片段：

```rust
pub async fn index(Query(search): Query<Search>) -> laravel::Result<View> {
    let users = User::query().filter(User::name.contains(&search.q)).get().await?;

    let partial = search.fragment.as_deref() == Some("results");

    Ok(view("users.index", data! { users }).fragment_if(partial, "results"))
}
```

现在 `/users?q=Alice` 会渲染完整页面，而 `/users?q=Alice&fragment=results` 则只渲染 `results` 块，方便前端 JavaScript 直接将其替换到 `#results` 中。

<a name="reloading-views"></a>
## 重载与部署视图

在[调试模式](configuration.md#debug-mode)下，Laravel 会在每次渲染时从磁盘重新加载模板，因此你修改后刷新浏览器即可立即生效。在非调试模式下，Laravel 会在视图首次渲染时编译并缓存它，直到应用重启。

由于应用是在运行时从 `resources/views` 读取视图，而不是将它们打包进二进制文件中，因此在自行部署到服务器时，请务必将 `resources/views` 一并放置在应用[基础路径](configuration.md#the-base-path)下的二进制文件同级目录中。如果部署到 [Laravel Cloud](https://laravel.com/cloud)，平台会自动为你处理好这一点。

<a name="views-from-packages"></a>
## 来自扩展包的视图

提供页面或邮件的[扩展包](packages.md)会使用 `laravel::embed!` 将模板内嵌进二进制文件中，然后在服务提供者中通过 `app.views()` 将它们注册到指定命名空间下：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

pub struct BillingServiceProvider;

impl ServiceProvider for BillingServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.views().namespace("billing", laravel::embed!("resources/views"));
    }
}
```

引用扩展包视图时需加上 `namespace::` 前缀，例如 `billing::invoice` 会解析到扩展包的 `resources/views/invoice.html`。若要在应用中覆盖扩展包的某个视图，只需将自定义模板放在 `resources/views/vendor/billing/invoice.html`，Laravel 会优先查找该路径，找不到时才回退到扩展包内嵌的版本。

如果你想把应用自己的部分视图存放在 `resources/views` 之外，也可以向 `namespace` 传入目录路径，例如在 `with_views` 中调用 `views.namespace("mail", "resources/mail")`。

<a name="other-template-engines"></a>
## 其他模板引擎

Laravel 默认使用 [MiniJinja](https://docs.rs/minijinja) 渲染 `.html` 模板。若要支持其他文件扩展名（如 `.md`），可以实现 `laravel::view::Engine` trait 并在服务提供者中注册它：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;
use laravel::view::{Engine, Html, Template};

pub struct Markdown;

impl Engine for Markdown {
    fn render(&self, template: &Template<'_>) -> laravel::Result<Html> {
        Ok(Html::raw(markdown::to_html(&template.source()?)))
    }
}

pub struct MarkdownServiceProvider;

impl ServiceProvider for MarkdownServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.views().engine("md", Markdown);
    }
}
```

此后，所有带有该扩展名的视图都会由你的引擎渲染，例如 `view("about", ())` 将渲染 `resources/views/about.md`。

<a name="testing-views"></a>
## 测试视图

在 [HTTP 测试](testing.md)中，你可以断言响应渲染了哪个视图，并检查传递给它的数据：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

use crate::models::User;

#[laravel::test]
async fn the_users_page_lists_users(app: Application) -> laravel::Result<()> {
    create!(User { name: "Taylor", email: "taylor@laravel.com", password: "password" }).await?;

    app.get("/users")
        .await
        .assert_view_is("users.index")
        .assert_view_has("users.0.name", "Taylor")
        .assert_view_where("users", |users: Vec<User>| users.len() == 1);

    Ok(())
}
```

`assert_view_has`、`assert_view_missing`、`assert_view_present` 和 `assert_view_where` 均支持“点”表示法，且检查的是直接传给 `view(...)` 的数据（不包括全局[共享](#sharing-data-with-all-views)的数据）。若要断言渲染后的 HTML 输出文本，请使用 `assert_see`。
