# Inertia

- [简介](#introduction)
- [Inertia 中间件](#the-inertia-middleware)
- [根视图](#the-root-view)
    - [使用其他根视图](#using-another-root-view)
- [渲染页面](#rendering-pages)
    - [Props 属性](#props)
    - [延迟加载 Props](#deferred-props)
    - [可见时加载](#load-when-visible)
    - [懒加载与其他 Props](#lazy-deferred-and-other-props)
- [共享数据](#shared-data)
- [链接与预取](#links-and-prefetching)
    - [预取（Prefetching）](#prefetching)
- [表单](#forms)
    - [验证错误](#validation-errors)
    - [闪存数据](#flash-data)
    - [重定向](#redirects)
- [轮询](#polling)
- [实时 Props](#live-props)
    - [配置客户端](#set-up-the-client)
    - [监听单个频道](#listen-on-one-channel)
    - [节流刷新](#throttle-refreshes)
    - [广播新值](#broadcast-new-values)
- [错误页面](#error-pages)
    - [将错误渲染为页面](#rendering-an-error-as-a-page)
    - [过期页面](#expired-pages)
- [历史记录加密](#history-encryption)
- [资源版本控制](#asset-versioning)
- [服务端渲染（SSR）](#server-side-rendering)
- [测试页面](#testing-pages)
    - [限定断言作用域](#scoping-assertions)
    - [测试局部重载](#testing-partial-reloads)

<a name="introduction"></a>
## 简介

构建单页应用（SPA）通常意味着要维护两套独立的应用：服务端的 JSON API 以及负责前端路由和数据拉取的客户端。[Inertia](https://inertiajs.com) 让你省去了编写 API 的麻烦——你可以像编写服务端渲染视图那样定义路由和处理器，每个处理器直接把所需的 props 传给 React、Vue 或 Svelte 页面组件进行渲染。

例如，下面这个位于 `src/http/handlers/posts.rs` 的处理器加载一篇文章，并将其传给 `Posts/Show` 组件：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}
```

位于 `resources/js/pages/Posts/Show.tsx` 的 React 组件会直接以 prop 的形式接收到 `post`：

```tsx
type Post = {
    id: number;
    title: string;
    body: string;
};

export default function Show({ post }: { post: Post }) {
    return (
        <article>
            <h1>{post.title}</h1>
            <p>{post.body}</p>
        </article>
    );
}
```

Laravel 通过默认启用的 `inertia` Cargo feature 内置了对 Inertia 的支持。新建的 Laravel 应用已经预配置好了 React、TypeScript、Tailwind 和 Vite Plus，并为你注册了 Inertia 中间件，因此你可以立即开始[渲染页面](#rendering-pages)。

> [!NOTE]
> 本指南主要介绍 Inertia 如何与 Laravel 集成及其最常用的功能。有关持久化布局、手动访问、滚动管理以及 Vue/Svelte 适配器等客户端完整特性，请参阅 [Inertia 官方文档](https://inertiajs.com/docs/v3)。

<a name="the-inertia-middleware"></a>
## Inertia 中间件

你可以在 `src/http/middleware` 中的 `HandleInertiaRequests` 中间件里配置 Inertia。它实现了 `inertia::Middleware` trait，其中的方法都有默认实现，因此你只需覆盖需要自定义的部分。默认情况下，新应用会向每个页面共享应用名称，并使用 `Error` 页面组件渲染错误：

```rust
use laravel::inertia::{self, Props, props};
use laravel::prelude::*;

pub struct HandleInertiaRequests;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, _request: &Request) -> laravel::Result<Props> {
        Ok(props! {
            name => laravel::config().app.name.clone(),
        })
    }

    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
```

该 trait 的其他方法可用于自定义[根视图](#using-another-root-view)和[资源版本](#asset-versioning)，`configure` 则用于调整[历史记录加密](#history-encryption)等设置。

新应用已在 `src/app.rs` 中将 `HandleInertiaRequests` 注册到 `web` [中间件组](middleware.md#middleware-groups)：

```rust
.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(inertia::middleware(HandleInertiaRequests));
    });
})
```

Inertia 仅在运行了 `HandleInertiaRequests` 的路由上生效。在 `web` 组之外的路由（如 `api` 路由）上调用 `inertia::render` 会返回服务端错误。

<a name="the-root-view"></a>
## 根视图

用户首次访问你的应用时，会收到一个名为“根视图（Root View）”的完整 HTML 文档，用于引导前端框架并挂载页面。后续的页面跳转则只会拉取下一个页面的 JSON 数据。默认情况下，根视图为 `resources/views/app.html`：

```html
<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        {{ vite_react_refresh() }}
        {{ vite("resources/js/app.tsx", "resources/js/pages/" ~ page.component ~ ".tsx") }}
        {{ inertia_head }}
    </head>
    <body>
        {{ inertia }}
    </body>
</html>
```

| 根视图中的表达式 | 渲染内容 |
| --- | --- |
| `{{ inertia }}` | Inertia 挂载页面的根元素。 |
| `{{ inertia_head }}` | 页面的 [Head 元数据](head.md#in-inertia-pages)。 |
| `{{ page }}` | 包含 `component`、`props`、`url` 和 `version` 的页面对象。 |
| `{{ vite(...) }}` | Vite 入口文件的资源标签。 |
| `{{ vite_react_refresh() }}` | Vite 开发服务器运行期间的 React Fast Refresh 脚本。 |

根视图本身是一个标准的[视图](views.md)，可以访问[全局共享给所有视图的数据](views.md#sharing-data-with-all-views)，也可以继承布局。如果只想在单次响应中向根视图传递数据（而不将其作为 Inertia prop 发送给前端），可以在 `render` 后链式调用 `with_view_data`：

```rust
inertia::render("Dashboard", ()).with_view_data("theme", "dark")
```

在非[调试模式](configuration.md#debug-mode)下，Laravel 会在启动时缓存根视图和 Vite manifest，因此重新构建前端资源后请记得重启应用。

<a name="using-another-root-view"></a>
### 使用其他根视图

若要使用其他模板作为根视图，请在 `HandleInertiaRequests` 上覆盖 `root_view`，并将视图名传给 `page.view`：

```rust
use laravel::inertia::{self, RootPage};
use laravel::view::Html;

impl inertia::Middleware for HandleInertiaRequests {
    fn root_view(&self, page: &RootPage<'_>) -> laravel::Result<Html> {
        page.view("layouts.inertia").render()
    }
}
```

<a name="rendering-pages"></a>
## 渲染页面

要在处理器中渲染 Inertia 页面，请传入页面组件名和 props 调用 `inertia::render`：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::User;

pub async fn show(user: User) -> Page {
    inertia::render("Users/Show", props! { user })
}
```

页面组件存放在 `resources/js/pages` 中，因此 `"Users/Show"` 对应渲染 `resources/js/pages/Users/Show.tsx`。

如果页面除了[共享数据](#shared-data)之外不需要任何额外 props，请将 `()` 作为第二个参数传入：`inertia::render("Dashboard", ())`。如果页面完全不需要处理器逻辑，可以直接使用 [`route.inertia("/about", "About")`](routing.md#view-and-inertia-routes) 注册路由。

<a name="props"></a>
### Props 属性

使用 `props!` 宏构建 props，其用法与视图的 `data!` 宏类似。既可以直接列出局部变量名，也可以使用 `name => value` 键值对。对于不是合法 Rust 标识符的键名（例如嵌套 props 的点号路径），请用引号括起：

```rust
inertia::render(
    "Users/Show",
    props! { user, can_edit => true, "auth.permissions" => ["edit"] },
)
```

键名会严格保留你编写的大小写格式，因此 `can_edit` 传到前端仍是 `can_edit`；如果前端期望驼峰命名，请写作 `canEdit => can_edit`。单独列出的变量是以借用方式传入的，因此你在之后仍可继续使用它；而 `name => value` 形式会转移所有权，除非你显式传入 `&value`。

你还可以在 `props!` 内部使用 `if`、`else if`、`else` 和 `if let` 块按条件包含 prop：

```rust
inertia::render("Users/Show", props! {
    user,
    if user.is_admin {
        can_edit => true,
    }
    if let Some(team) = &user.team {
        team,
    }
})
```

当 `if` 条件为假时，该 prop 会被完全省略，而不会作为 `null` 发送（这与 `Option::None` 不同）。如果某个条件表达式在一个分支返回 `inertia::once` 等 prop 辅助函数，而在另一个分支返回 `null`，请使用 `inertia::null()` 使两个分支具有相同的 `Prop` 类型：

```rust
inertia::render("Users/Show", props! {
    user => if let Some(user) = user {
        inertia::once(async move || user)
    } else {
        inertia::null()
    },
})
```

如果你更喜欢强类型结构体，也可以直接向 `inertia::render` 传入任何实现了 `Serialize` 的结构体来替代 `props!`：

```rust
#[derive(Serialize)]
struct ShowProps {
    user: User,
    can_edit: bool,
}

inertia::render("Users/Show", ShowProps { user, can_edit: true })
```

所有 prop 都会发送给浏览器，任何查看页面数据的人都能看到。请只发送页面真正需要的数据，并用 `#[serde(skip)]` 标记模型中的私密字段。`PasswordHash` 和 `RememberToken` 未实现 `Serialize`，因此绝不会意外泄露到 props 中。

<a name="deferred-props"></a>
### 延迟加载 Props

当页面包含开销较大的数据（如用户的文章列表或仪表盘统计数据），且不应拖慢页面首次渲染时，可以用 `inertia::defer` 包裹它。Inertia 会在首次响应中省略该 prop，并在页面挂载后立即在后台自动发起请求拉取它：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Post, User};

pub async fn show(user: User) -> Page {
    let user_id = user.id;

    inertia::render("Users/Show", props! {
        user,
        posts => inertia::defer(async move || {
            Post::query().filter(Post::user_id.eq(user_id)).get().await
        }),
    })
}
```

由于 prop 回调会在处理器返回之后才执行，它们不能借用处理器中的局部变量。请使用 `async move` 捕获拥有所有权的值，并提前复制或克隆处理器同时需要的值（如上面的 `user_id`）。

在前端，用 Inertia 的 `<Deferred>` 组件包裹需要延迟展示的内容，并传入 `fallback` 元素在加载期间显示：

```tsx
import { Deferred } from "@inertiajs/react";

type User = { id: number; name: string };
type Post = { id: number; title: string };

export default function Show({ user, posts }: { user: User; posts?: Post[] }) {
    return (
        <div>
            <h1>{user.name}</h1>

            <Deferred data="posts" fallback={<div>Loading posts...</div>}>
                <ul>
                    {posts?.map((post) => (
                        <li key={post.id}>{post.title}</li>
                    ))}
                </ul>
            </Deferred>
        </div>
    );
}
```

默认情况下，页面上所有延迟加载的 props 会在同一次后续请求中一并拉取。若希望较慢的 prop 在独立的并行请求中拉取，可以用 `.group(...)` 将它们分配到不同的命名分组。你还可以链式调用 `.rescue()`，使单个 prop 失败时不会导致同请求中的其他 props 一并加载失败：

```rust
posts => inertia::defer(async move || {
    Post::query().filter(Post::user_id.eq(user_id)).get().await
})
.group("posts")
.rescue(),
```

<a name="load-when-visible"></a>
### 可见时加载

有时页面下方较远处的区域（如评论或相关推荐）只有在用户真正滚动到该位置时才需要加载。此时可以在服务端使用 `inertia::optional`，并在前端配合 Inertia 的 `<WhenVisible>` 组件：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Comment, Post};

pub async fn show(post: Post) -> Page {
    let post_id = post.id;

    inertia::render("Posts/Show", props! {
        post,
        comments => inertia::optional(async move || {
            Comment::query().filter(Comment::post_id.eq(post_id)).get().await
        }),
    })
}
```

在前端，`<WhenVisible>` 会使用 `IntersectionObserver` 监听该元素，一旦它进入视口就自动请求 `comments` prop：

```tsx
import { WhenVisible } from "@inertiajs/react";

export default function Show({ post, comments }: { post: Post; comments?: Comment[] }) {
    return (
        <article>
            <h1>{post.title}</h1>
            <p>{post.body}</p>

            <WhenVisible data="comments" fallback={<div>Loading comments...</div>}>
                <ul>
                    {comments?.map((comment) => (
                        <li key={comment.id}>{comment.body}</li>
                    ))}
                </ul>
            </WhenVisible>
        </article>
    );
}
```

你还可以传入像素单位的 `buffer` 属性（例如 `buffer={500}`），在用户快要滚动到该元素之前提前开始加载数据。

<a name="lazy-deferred-and-other-props"></a>
### 懒加载与其他 Props

除了延迟加载 props，Inertia 还提供了一系列 prop 辅助函数，用于控制每个 prop 何时求值以及在局部重载（例如用户切换筛选条件时调用 `router.reload({ only: ['posts'] })`）期间客户端如何更新它：

| Prop | 行为说明 |
| --- | --- |
| `inertia::lazy(async \|\| { .. })` | 仅当该 prop 包含在本次响应中时才执行求值。 |
| `inertia::optional(..)` | 仅当局部重载显式请求该 prop 时才发送。 |
| `inertia::always(value)` | 在每次响应中都包含，即使局部重载未请求它。 |
| `inertia::merge(value)` | 在客户端追加到现有 prop 值中，适用于“加载更多”列表。 |
| `inertia::once(..)` | 解析一次并在客户端缓存。链式调用 `.until(7.days())` 可在指定时长后过期，调用 `.fresh_if(cond)` 可按条件强制刷新。 |
| `inertia::scroll_with(async \|\| { .. })` | 包装一个[分页器](pagination.md#infinite-scroll)以配合 Inertia 的 `<InfiniteScroll>` 组件使用（`inertia::scroll(paginator)` 用于包装已查询出的分页器）。 |

你可以在任意 prop 上链式调用 `.when(condition, |prop| ..)` 以按条件应用修饰器。任何 prop 回调都可以返回 `laravel::Result` 并使用 `?`。Laravel 处理回调错误的方式与处理处理器错误完全一致，因此 `or_abort` 在回调内部同样可用。

<a name="shared-data"></a>
## 共享数据

有些数据是每个页面都需要用到的，例如导航栏中显示的当前登录用户。与其在每个处理器中重复传递，不如在 `HandleInertiaRequests::share` 中返回它们，这样每个页面都会连同自身 props 一起收到这些共享数据。由于 `share` 是异步函数且返回 `laravel::Result`，它可以查询数据库并使用 `?`。请保持共享数据精简，因为每次 Inertia 响应都会携带它们。

要共享当前登录用户，请调用 [`request.user()`](authentication.md#retrieving-the-logged-in-user)；对于未登录访客，页面会收到 `null`：

```rust
use laravel::inertia::{self, Props, props};
use laravel::prelude::*;
use serde_json::json;

use crate::models::User;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;

        Ok(props! {
            auth => json!({ "user": user }),
        })
    }
}
```

`share` 会在你的处理器运行之前于每次请求上执行。如果某个共享 prop 计算开销较大，或者可能会被你的处理器修改（例如存储在 Session 中的购物车商品数量），请用 [`inertia::lazy`](#lazy-deferred-and-other-props) 包裹它，让 Inertia 在处理器返回后渲染页面时再求值。由于懒加载回调不能借用 `request`，请克隆一份 `Session` 句柄（它共享同一份请求的 Session 数据）并移入闭包：

```rust
async fn share(&self, request: &Request) -> laravel::Result<Props> {
    let session = request.session()?.clone();

    Ok(props! {
        cartCount => inertia::lazy(async move || {
            session.get::<Vec<String>>("cart").unwrap_or_default().len()
        }),
    })
}
```

由于 `share` 是在处理器运行前读取已认证用户的，因此每当执行登录或登出操作后，请务必返回重定向，以便下一个页面接收到更新后的用户信息。

<a name="links-and-prefetching"></a>
## 链接与预取

要在页面间跳转而不触发整页刷新，请使用 Inertia 的 `<Link>` 组件替代标准的 `<a>` 标签：

```tsx
import { Link } from "@inertiajs/react";

export default function Navigation() {
    return (
        <nav>
            <Link href="/dashboard">Dashboard</Link>
            <Link href="/posts">Posts</Link>
            <Link href="/logout" method="post" as="button">
                Log out
            </Link>
        </nav>
    );
}
```

当链接使用 `GET` 之外的 HTTP 方法（如 `POST` 或 `DELETE`）时，请传入 `as="button"`，让 Inertia 渲染 `<button>` 元素而不是 `<a>` 标签。

<a name="prefetching"></a>
### 预取（Prefetching）

为了让页面切换感觉像瞬间完成，可以为任意 `<Link>` 添加 `prefetch` 属性。默认情况下，当用户将鼠标悬停在链接上超过 75 毫秒时，Inertia 会预取目标页面的数据并短暂缓存响应，使点击链接时立即渲染：

```tsx
import { Link } from "@inertiajs/react";

<Link href="/dashboard" prefetch>
    Dashboard
</Link>
```

如果希望链接一挂载就立即预取而无需等待鼠标悬停，请传入 `prefetch="mount"`。你也可以通过 `cacheFor` 自定义预取响应的缓存时间：

```tsx
<Link href="/dashboard" prefetch="mount" cacheFor="1m">
    Dashboard
</Link>
```

由于用户可能只是悬停而并未真正点击链接，你可以在 Rust 处理器中检查 [`request.prefetch()`](requests.md#content-negotiation)，以跳过增加页面浏览量等副作用操作。

<a name="forms"></a>
## 表单

Inertia 的 `<Form>` 组件和 `useForm` Hook 可以向你的 Laravel 处理器发送标准的 HTTP 请求，同时避免整页刷新。处理器验证输入、保存数据并返回重定向后，Inertia 会自动更新页面（或展示验证错误）。

对于绝大多数表单，Inertia 的 `<Form>` 组件用起来就像标准 HTML `<form>` 一样，并通过 render prop 暴露 `errors`、`processing` 等状态：

```tsx
import { Form } from "@inertiajs/react";

export default function CreatePost() {
    return (
        <Form action="/posts" method="post">
            {({ errors, processing }) => (
                <>
                    <div>
                        <input type="text" name="title" placeholder="Title" />
                        {errors.title && <p>{errors.title}</p>}
                    </div>

                    <div>
                        <textarea name="body" placeholder="Write your post..." />
                        {errors.body && <p>{errors.body}</p>}
                    </div>

                    <button type="submit" disabled={processing}>
                        {processing ? "Publishing..." : "Publish"}
                    </button>
                </>
            )}
        </Form>
    );
}
```

当你需要以编程方式控制表单状态时（例如动态修改字段或在提交后重置表单值），请改用 `useForm` Hook：

```tsx
import { useForm } from "@inertiajs/react";

export default function CreatePost() {
    const { data, setData, post, processing, errors } = useForm({
        title: "",
        body: "",
    });

    function submit(event: React.FormEvent) {
        event.preventDefault();
        post("/posts");
    }

    return (
        <form onSubmit={submit}>
            <div>
                <input
                    type="text"
                    value={data.title}
                    onChange={(event) => setData("title", event.target.value)}
                />
                {errors.title && <p>{errors.title}</p>}
            </div>

            <div>
                <textarea
                    value={data.body}
                    onChange={(event) => setData("body", event.target.value)}
                />
                {errors.body && <p>{errors.body}</p>}
            </div>

            <button type="submit" disabled={processing}>
                Publish
            </button>
        </form>
    );
}
```

在服务端，处理器使用 `Valid<T>` 验证提交内容、保存记录并返回重定向：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

如果验证失败，Laravel 会自动重定向回原页面并填充 `errors`，`<Form>` 和 `useForm` 会立即显示每个字段的错误信息，同时完整保留用户的输入。

> [!NOTE]
> 关于文件上传、重置字段、脏状态（dirty state）以及其他客户端表单选项，请参阅 [Inertia 表单文档](https://inertiajs.com/docs/v3/the-basics/forms)。

<a name="validation-errors"></a>
### 验证错误

使用基于 `Valid<T>` 或 `request.validate::<T>().await?` 的[强类型验证](validation.md)校验表单提交。验证失败时，Laravel 会自动重定向回表单并填充页面的 `errors` prop，使 Inertia 的表单辅助工具能够直接展示各个字段的错误。

如果处理器在业务逻辑中发现了验证规则未能捕获的错误（例如名称已被占用），可以使用 `invalid!` 返回该错误，它会自动重定向并填充 `errors` prop：

```rust
use laravel::validation::invalid;

invalid!(name => "This name is already in use.");
```

<a name="flash-data"></a>
### 闪存数据

保存表单后，你通常希望在下一个页面上显示一条 Toast 提示或确认横幅。调用 `inertia::flash`，它的行为类似于 [Session 闪存数据](session.md#flash-data)，但会将值放在页面的 `flash` 字段而非 `props` 中，因此用户点击浏览器后退按钮时消息不会再次出现：

```rust
use laravel::inertia;
use laravel::prelude::*;

pub async fn store() -> laravel::Result<Redirect> {
    // 创建用户...

    inertia::flash("toast", "User created!")?;

    Ok(Redirect::back())
}
```

闪存的值可以是任何支持序列化为 JSON 的类型。若要在直接渲染的页面上闪存数据，只需在 `inertia::render` 后链式调用 `flash`：

```rust
inertia::render("Users/Index", props! { users }).flash("toast", "Welcome back!")
```

如果想在一次链式调用中完成闪存消息并重定向，可以在处理器中接收 `Inertia` 参数：

```rust
use laravel::inertia::{HttpResponse, Inertia};

pub async fn update(inertia: Inertia) -> HttpResponse {
    // 更新用户...

    inertia.flash("toast", "User updated!").back()
}
```

在 React 布局中，从 `usePage().flash` 读取闪存值。Inertia 默认将闪存值类型设为 `unknown`，因此在渲染前请先检查类型（例如判断 `toast` 是否为字符串）：

```tsx
import { usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';

export default function Layout({ children }: { children: ReactNode }) {
    const { toast } = usePage().flash;

    return (
        <main>
            {typeof toast === 'string' && <div role="status">{toast}</div>}
            {children}
        </main>
    );
}
```

<a name="redirects"></a>
### 重定向

在 Inertia 处理器中像往常一样使用 [`Redirect`](responses.md#redirects) 进行重定向即可。在 `PUT`、`PATCH` 或 `DELETE` 请求之后，Laravel 会自动将 `302` 重定向转换为 `303`，确保浏览器使用 `GET` 请求跟随跳转。

由于 Inertia 的 XHR 请求无法跟随跳转到外部域名，当需要重定向到外部 URL（例如 Stripe 结账页）或强制整页重新加载时，请返回 `inertia::location`：

```rust
use laravel::inertia::{self, HttpResponse};

pub async fn billing() -> laravel::Result<HttpResponse> {
    inertia::location("https://billing.stripe.com/p/session/test_123")
}
```

<a name="polling"></a>
## 轮询

如果某个页面需要按固定时间间隔保持数据最新，而又不想引入 WebSockets，可以使用 Inertia 的 `usePoll` Hook。只需传入轮询间隔（毫秒），Inertia 就会按计划自动重载页面，并在组件卸载时自动停止轮询：

```tsx
import { usePoll } from "@inertiajs/react";

export default function Dashboard({ stats }: { stats: Stats }) {
    usePoll(5000);

    return <div>Active users: {stats.activeUsers}</div>;
}
```

如果希望每次轮询只刷新特定的 props，可以将局部重载选项作为第二个参数传入。你还可以解构出 `start` 和 `stop` 来手动控制轮询启停：

```tsx
import { usePoll } from "@inertiajs/react";

export default function Notifications({ notifications }: { notifications: Notification[] }) {
    const { start, stop } = usePoll(
        5000,
        { only: ["notifications"] },
        { autoStart: false },
    );

    return (
        <div>
            <button onClick={start}>Start polling</button>
            <button onClick={stop}>Stop polling</button>
        </div>
    );
}
```

<a name="live-props"></a>
## 实时 Props

有些页面展示的数据会在用户浏览期间实时变化（例如订单状态或未读通知数量）。当页面收到匹配的[广播事件](broadcasting.md)时，实时 prop（Live Prop）会自动刷新。默认情况下，Inertia 客户端会针对该 prop 触发一次局部重载，从处理器获取最新值。

要将一个 prop 设为实时 prop，只需为其 `live` 方法传入 `inertia::on(&event)`。该 prop 会自动监听该事件广播的所有频道：

```rust
use laravel::event::Event;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::Order;

#[derive(Event)]
#[event(broadcast(private = "orders.{order_id}"))]
pub struct OrderUpdated {
    pub order_id: i64,
}

pub async fn show(Params(order_id): Params<i64>) -> laravel::Result<Page> {
    Ok(inertia::render("Orders/Show", props! {
        order => inertia::lazy(async move || Order::find(order_id).await)
            .live(inertia::on(&OrderUpdated { order_id })?),
    }))
}
```

`inertia::on` 只读取事件的频道名和事件名，并不会分发该事件。如果希望同一个 prop 响应多个事件，多次链式调用 `.live(...)` 即可。实时 prop 也可以同时是 `defer`、`optional`、`once` 或 `always`，但 `merge` prop 不能设为实时。

<a name="set-up-the-client"></a>
### 配置客户端

实时 props 需要 Inertia 前端客户端 `3.11` 或更高版本，并在 `createInertiaApp` 的 `live` 选项中传入传输层。在 React 中配合 Reverb 使用时，请先[安装并配置 Echo](broadcasting.md#installing-echo)，然后在 `resources/js/app.tsx` 中传入 `echo()` 传输层：

```js
import { createInertiaApp } from '@inertiajs/react';
import { echo } from '@inertiajs/react/echo';
import { configureEcho } from '@laravel/echo-react';

configureEcho({
    broadcaster: 'reverb',
    namespace: false,
});

createInertiaApp({
    live: echo(),
    // ...
});
```

随着用户在页面间导航，Inertia 会自动完成订阅和取消订阅。私有频道和存在频道需要频道授权；详情请参阅广播指南中的[授权频道订阅](broadcasting.md#authorizing-subscriptions)一节。

要在本地测试实时 props，请将[广播](broadcasting.md#configuration)配置为使用 Reverb，并在运行应用和队列处理器的同时运行 `laravel reverb:start`。关于运行本地服务器的更多信息，请参阅 [WebSockets 指南](websockets.md)。

<a name="listen-on-one-channel"></a>
### 监听单个频道

默认情况下，实时 prop 会监听对应事件广播的所有频道。如果 `OrderUpdated` 同时广播到 `orders.42` 和 `orders`，那么任何订单变更都会触发刷新。若只想监听单个特定频道，或者不想构造事件实例就订阅，请使用 `inertia::on_channel`：

```rust
use laravel::broadcast::Channel;

orders => inertia::defer(async || Order::all().await)
    .live(inertia::on_channel::<OrderUpdated>(Channel::private("orders")?)),
```

`on_channel` 使用 `#[derive(Event)]` 自动生成的事件名。如果你的事件手动覆盖了 `broadcast_as`，请改用带事件实例的 `inertia::on`。

<a name="throttle-refreshes"></a>
### 节流刷新

默认情况下，Inertia 客户端对每个实时 prop 每秒最多刷新一次。如需调整特定 prop 的刷新间隔，可链式调用 `.throttle(...)` 传入时长；在该时间窗口内收到的多次事件会被合并为一次刷新：

```rust
orders => inertia::defer(async || Order::all().await)
    .live(inertia::on_channel::<OrderUpdated>(Channel::private("orders")?))
    .throttle(5.seconds()),
```

<a name="broadcast-new-values"></a>
### 广播新值

默认情况下，每个监听事件的已打开标签页都会向服务器发起一次局部重载请求；如果数千个浏览器同时打开同一个仪表盘，这可能会造成流量尖峰。若希望直接在广播载荷中推送更新后的 prop 值，请在[自定义 `Broadcast` 实现](broadcasting.md#custom-broadcasts)中实现 `broadcast_props`，以 prop 名称为键返回数据：

```rust
use laravel::broadcast::{Broadcast, Channel};
use laravel::event::Event;
use serde_json::{Value, json};

#[derive(Event)]
#[event(broadcast)]
pub struct OrderUpdated {
    pub order_id: u64,
    pub status: String,
}

impl Broadcast for OrderUpdated {
    fn broadcast_on(&self) -> laravel::Result<Vec<Channel>> {
        Ok(vec![Channel::private(format!("orders.{}", self.order_id))?])
    }

    fn broadcast_props(&self) -> laravel::Result<Value> {
        Ok(json!({ "order": { "id": self.order_id, "status": self.status } }))
    }
}
```

Inertia 客户端会直接在浏览器中更新这些 props，无需发起额外的 HTTP 请求。

Inertia 客户端在每次请求中都会携带当前页面的 Socket ID，因此使用 `broadcast::event(event).to_others()` 分发事件可以跳过触发本次变更的那个标签页。有关广播分发选项的更多信息，请参阅广播指南中的[分发选项](broadcasting.md#dispatch-options)一节。

> [!WARNING]
> 同一频道上的所有订阅者都会收到完全相同的广播载荷。请仅广播所有订阅者都有权查看的 prop 值，需要按用户区分的数据仍应通过常规局部重载来刷新。

<a name="error-pages"></a>
## 错误页面

当发生错误或访客请求了不存在的 URL 时，你通常希望错误页面也能保持应用的整体布局。在 `HandleInertiaRequests::error_page` 中返回一个组件名称，即可使用该 Inertia 组件渲染错误：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
```

`Error` 组件会收到一个包含 `status` 和 `message` 的 `error` prop（内容与内置[错误页面](errors.md#error-pages)一致），以及你的所有共享 props。请在 `Error` 组件中将共享 props 视为可选，因为任何在错误页面解析失败的共享 prop 都会被省略。期望 JSON 的 API 请求仍会收到 JSON，而[调试模式](errors.md#debug-mode)下的服务端故障依然会展示调试页面。

在运行 `HandleInertiaRequests` 的路由上，该组件会替代 HTML [错误视图](errors.md#error-pages)。由于未匹配到任何路由的 URL 不会执行路由中间件，新应用在 `src/routes/web.rs` 末尾添加了 `route.fallback(async || laravel::abort(404))`，使 `404` 页面也能通过 Inertia 的 `Error` 组件渲染。

<a name="rendering-an-error-as-a-page"></a>
### 将错误渲染为页面

若要使用专属的 Inertia 页面渲染特定错误类型（例如包含更新账单信息链接的银行卡拒付页面），请在 `src/app.rs` 中注册一个错误[渲染器](errors.md#rendering-errors)，并通过 `request.inertia()` 渲染页面：

```rust
use laravel::inertia::props;
use laravel::prelude::*;
use serde_json::json;

#[derive(Debug, thiserror::Error)]
#[error("Your card was declined.")]
pub struct CardDeclined {
    pub code: String,
}

Application::configure()
    .with_errors(|errors, _| {
        errors
            .status::<CardDeclined>(402)
            .render(|error: &CardDeclined, request, status| {
                if request.wants_json() {
                    let body = json!({
                        "message": error.to_string(),
                        "code": error.code,
                    });

                    return Some((status, Json(body)).into_response());
                }

                let page = request
                    .inertia()?
                    .render("Billing/CardDeclined", props! { code => &error.code });

                Some((status, page).into_response())
            });
    })
```

在未运行 `HandleInertiaRequests` 的路由上，`request.inertia()` 返回 `None`，因此 `?` 会使这些路由回退到 Laravel 的默认错误渲染。

<a name="expired-pages"></a>
### 过期页面

未通过 [CSRF 防护](csrf.md#how-laravel-protects-your-application)的请求会收到 `419 Page Expired` 响应。HTTPS 下的现代浏览器可以通过来源校验，但在纯 HTTP 或旧版浏览器中，用户在表单打开期间 Session 过期就会遇到 `419`。由于 CSRF 防护在 `HandleInertiaRequests` 之前运行，Laravel 默认会渲染内置的 `419` 页面，Inertia 客户端则会将其显示在表单上方的弹窗中。

为了提供更顺畅的体验，可以在 `src/app.rs` 中注册一个[响应调整器](errors.md#adjusting-every-error-response)，将用户重定向回原表单并附上提示：

```rust
use laravel::prelude::*;

Application::configure()
    .with_errors(|errors, _| {
        errors.respond(|response, _error, request| {
            if response.status() == 419 && request.header("X-Inertia").is_some() {
                return Redirect::back()
                    .status(303)
                    .with("status", "The page expired. Please try again.")
                    .into_response();
            }

            response
        });
    })
```

请同时保留 `X-Inertia` 请求头检查和 `303` 状态码：

- 检查 `X-Inertia` 将重定向限制为仅对 Inertia 访问生效，从而确保 JSON 客户端仍收到 `419` JSON 响应，跨站表单提交仍收到错误页面。
- 返回 `303` 会指示浏览器使用 `GET` 方法跟随重定向。由于此时 `HandleInertiaRequests` 尚未运行，Laravel 还没有为 `PUT`、`PATCH` 或 `DELETE` 请求将 `302` 转为 `303`，直接返回 `302` 会导致浏览器重复原始请求方法。

由于 `HandleInertiaRequests` 尚未运行，请使用 `Redirect::with` 将提示存为 [Session 闪存数据](session.md#flash-data)。随后在 `HandleInertiaRequests::share` 中从 Session 读取 `status` 即可。目标页面会在 `props.status`（而非 `flash` 字段）中收到该提示：

```rust
async fn share(&self, request: &Request) -> laravel::Result<Props> {
    Ok(props! {
        status => request.session()?.get::<String>("status"),
    })
}
```

<a name="history-encryption"></a>
## 历史记录加密

Inertia 会将每个页面的 props 缓存在浏览器的历史状态中，以便点击后退按钮时无需请求服务器即可瞬间恢复之前的页面。然而在用户退出登录后，其他人点击后退按钮仍可能看到登录期间浏览过的私密页面。为了防止这种情况，请在 `HandleInertiaRequests::configure` 中启用历史记录加密：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn configure(&self, config: inertia::Config) -> inertia::Config {
        config.encrypt_history(true)
    }
}
```

然后在用户[退出登录](authentication.md#logging-out)时调用 `inertia::clear_history()?`。Inertia 会丢弃其加密密钥，使浏览器的后退按钮再也无法解密之前访问过的页面。

如果只想加密特定页面，可以保持 `configure` 不变，仅在 `inertia::render` 后链式调用 `.encrypt_history(true)`：

```rust
inertia::render("Billing/Invoices", props! { invoices }).encrypt_history(true)
```

历史记录加密依赖浏览器的 Web Crypto API，因此仅在 HTTPS 和 `localhost` 下可用。

<a name="asset-versioning"></a>
## 资源版本控制

当你部署了新的前端资源时，已经打开应用的用户仍在运行旧版 JavaScript。Inertia 会在他们下一次访问时检测到版本不匹配，并自动执行一次整页刷新以加载新资源。

默认情况下，Laravel 通过计算 Vite 构建 manifest 的哈希来确定资源版本。如果想自行提供资源版本号，请在 `HandleInertiaRequests` 上覆盖 `version`：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn version(&self) -> Option<String> {
        Some(env!("CARGO_PKG_VERSION").to_owned())
    }
}
```

<a name="server-side-rendering"></a>
## 服务端渲染（SSR）

未开启服务端渲染时，访客首次加载页面会先收到一个空的根容器，直到浏览器下载并执行完 JavaScript 包后才会呈现内容。服务端渲染（SSR）会在服务端预先生成初始 HTML，使浏览器和搜索引擎能够立即收到完整的页面标记。

SSR 默认关闭，可在 `.env` 中开启：

```ini
INERTIA_SSR=true
```

在本地开发期间，Vite 会按需渲染页面。在生产环境中，请运行 `npm run build:ssr` 构建 SSR 包，并使用 `node bootstrap/ssr/app.js` 与 Laravel 二进制文件并行运行 SSR 服务。请确保在启动应用前 SSR 包已存在，因为在非调试模式下，Laravel 仅在启动时检查一次。

如果 SSR 服务不可达或某个页面渲染失败，Laravel 会自动回退到常规的客户端渲染。

> [!NOTE]
> 如果你部署到 [Laravel Cloud](https://laravel.com/cloud)，Cloud 会自动为你构建并运行 Inertia SSR 服务，无需额外管理服务器。

<a name="testing-pages"></a>
## 测试页面

在 [HTTP 测试](testing.md)中，对测试响应调用 `assert_inertia()` 即可针对渲染的页面组件和 props 编写断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_user_page_shows_the_user(app: Application) {
    app.get("/users/1")
        .await
        .assert_inertia()
        .component("Users/Show")
        .has("user")
        .equals("user.name", "Taylor")
        .missing("user.password");
}
```

Prop 路径支持“点”表示法，如 `user.name` 或 `users.0.name`。调用 `component(...)` 还会校验 `resources/js/pages` 中是否存在对应的页面文件，因此拼写错误的组件名会导致测试失败。

| 断言方法 | 断言内容 |
| --- | --- |
| `component(name)`, `url(url)`, `version(version)` | 页面的组件名、URL 或资源版本。 |
| `has(path)`, `missing(path)` | 某个 prop 是否存在或缺失。 |
| `has_any(&[..])` | 列出的 props 中至少存在一个。 |
| `equals(path, value)` | Prop 的值（对象比较忽略键顺序）。 |
| `satisfies(path, \|value: T\| ..)` | Prop 能反序列化为 `T` 且满足闭包条件，如 `\|views: u64\| views > 10`。 |
| `contains(path, item)` | 列表项或对象值完整等于 `item`。如需局部检查，请使用 `satisfies`。 |
| `has_count(path, count)`, `has_count_in(path, 1..=3)` | 列表或对象 prop 包含的元素个数。 |
| `deferred(group, &[..])` | 指定分组中延迟加载的 props。 |
| `flash(path, value)`, `has_flash(path)`, `missing_flash(path)` | 页面的闪存数据。 |
| `scope(path, ..)`, `first(path, ..)`, `each(path, ..)` | 断言嵌套对象或列表项内的 props，详见下方[限定断言作用域](#scoping-assertions)。 |

<a name="scoping-assertions"></a>
### 限定断言作用域

要断言嵌套对象，可以使用 `scope` 限定作用域，闭包内的路径均相对于该作用域 prop。使用 `first` 可限定到列表的第一项，使用 `each` 可断言列表中的每一项：

```rust
app.get("/posts")
    .await
    .assert_inertia()
    .has_count("posts", 2)
    .first("posts", |post| {
        post.equals("title", "Hello")
            .satisfies("views", |views: u64| views > 10)
            .scope("author", |author| author.equals("name", "Taylor").etc())
    })
    .each("posts", |post| post.has("id").missing("author.email").etc());
```

如果在作用域对象内部存在未被断言的 prop，作用域闭包会报错，从而帮你捕获意外泄露到页面上的字段。如果希望允许其余未断言的 props 存在，请在作用域末尾调用 `etc()`。

<a name="testing-partial-reloads"></a>
### 测试局部重载

要测试页面在[局部重载](#lazy-deferred-and-other-props)期间的行为，可以直接在已断言的页面上触发重载。`reload_only` 仅请求指定的 props（对应 `router.reload({ only: [..] })`），`reload_except` 请求除指定项外的所有 props，`reload` 则重载整个页面。每次重载都会复用原请求的请求头、Cookie 和已认证用户：

```rust
let page = app.get("/posts/1").await.assert_inertia();

page.missing("reviews");

page.reload_only(&["reviews"]).await.has_count("reviews", 3);

page.reload_except(&["reviews"]).await.has("post").missing("reviews");
```

若要模拟浏览器在初始渲染后拉取[延迟加载 props](#deferred-props)，请调用 `load_deferred_props`，或调用 `load_deferred_groups` 仅加载指定的延迟分组：

```rust
let page = app.get("/dashboard").await.assert_inertia();

page.missing("stats").deferred("default", &["stats"]);

page.load_deferred_props().await.has("stats.visits");

page.load_deferred_groups(&["sidebar"]).await.has("teams");
```
