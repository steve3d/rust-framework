# 响应

- [简介](#introduction)
- [创建响应](#creating-responses)
    - [字符串与 JSON](#strings-and-json)
    - [HTML](#html)
    - [Inertia](#inertia)
    - [201 Created 与 204 No Content](#created-and-no-content)
    - [状态码与响应头](#status-codes-and-headers)
    - [Cookie](#cookies)
- [重定向](#redirects)
    - [重定向到路由](#redirecting-to-routes)
    - [携带闪存 Session 数据重定向](#redirecting-with-flashed-session-data)
    - [重定向到预期页面](#redirecting-to-the-intended-page)
    - [重定向状态码](#redirect-status-codes)
- [文件响应](#files)
    - [文件下载](#file-downloads)
    - [直接展示文件](#file-responses)
    - [下载动态生成的内容](#downloads-of-generated-content)
- [流式响应](#streamed-responses)
    - [流式 JSON 响应](#streamed-json-responses)
    - [事件流（SSE）](#event-streams)
- [自定义响应类型](#responses-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用中的每条路由和每个处理器都会返回一个 HTTP 响应，发送回用户的浏览器或 API 客户端。你很少需要手动构造 HTTP 响应，因为 Laravel 会自动将任何实现了 `IntoResponse` 的值转换为完整的响应。

无论处理器返回的是纯文本、JSON、渲染后的视图、重定向、文件下载还是实时数据流，Laravel 都会自动为你处理好状态码、响应头和响应体。

<a name="creating-responses"></a>
## 创建响应

<a name="strings-and-json"></a>
### 字符串与 JSON

最基础的响应就是字符串，Laravel 会将其作为纯文本发送：

```rust
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.get("/", async || "Hello World");
}
```

在构建 API 或返回结构化数据时，只需用 `Json` 包裹任意实现了 `Serialize` 的值。Laravel 会将其序列化并自动将 `Content-Type` 响应头设为 `application/json`：

```rust
use laravel::prelude::*;

#[derive(Serialize)]
pub struct Health {
    pub status: &'static str,
    pub version: &'static str,
}

pub async fn health() -> Json<Health> {
    Json(Health {
        status: "ok",
        version: "1.0.0",
    })
}
```

对于临时性的简单 JSON 载荷，专门定义结构体显得过于繁琐，此时可以改用 `serde_json::json!`：

```rust
use laravel::prelude::*;
use serde_json::{Value, json};

pub async fn status() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "version": "1.0.0",
    }))
}
```

由于[模型](models.md)实现了 `Serialize`，你也可以直接返回用 `Json` 包裹的单个模型或模型列表：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn index() -> laravel::Result<Json<Vec<User>>> {
    let users = User::all().await?;

    Ok(Json(users))
}
```

任何标注了 `#[serde(skip)]` 的字段都会被排除在 JSON 输出之外。新应用的 `User` 模型正是通过这种方式跳过了 `password` 和 `remember_token` 字段，确保它们不会在 JSON 响应中泄露。

<a name="html"></a>
### HTML

如果要在服务端渲染 HTML 页面，请返回一个[视图](views.md)：

```rust
use laravel::prelude::*;
use laravel::view::View;

pub async fn about() -> View {
    view("about", data! { company => "Laravel" })
}
```

有时你手头已经有了受信任的 HTML 内容（例如构建步骤从 Markdown 生成的服务条款页面）。将其包裹在 `Html::raw` 中即可直接作为 HTML 发送而不进行转义：

```rust
use laravel::view::Html;

pub async fn terms() -> Html {
    Html::raw(include_str!("../../../resources/terms.html"))
}
```

<a name="inertia"></a>
### Inertia

如果你想使用 React、Vue 或 Svelte 构建前端，同时又不想单独开发和维护一套 API，可以改用 [Inertia](inertia.md) 响应来替代服务端渲染的视图。只需将前端页面组件名及其 props 传给 `inertia::render`：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}
```

有关渲染 Inertia 页面、共享数据以及在前端处理表单的更多内容，请参阅 [Inertia 指南](inertia.md)。

<a name="created-and-no-content"></a>
### 201 Created 与 204 No Content

在编写 JSON API 时，创建资源后通常返回 `201 Created`，删除资源后通常返回 `204 No Content`。Laravel 提供了 `Created`（将值序列化为 JSON 并附带 `201` 状态码）和 `NoContent`（发送空的 `204` 响应）。

在下面这个 `posts` 处理器模块中，`NewPost` 是文章的[填充结构体](models.md#fill-structs)，`store` 为当前登录用户创建文章，`destroy` 删除路由指定的文章：

```rust
use laravel::http::{Created, NoContent};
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
) -> laravel::Result<Created<Post>> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(Created(post))
}

pub async fn destroy(post: Post) -> laravel::Result<NoContent> {
    post.delete().await?;

    Ok(NoContent)
}
```

如果还想告知客户端新创建的资源位于何处，可以附带一个包含其 URL 的 `Location` 响应头。在 `Created` 上调用 `with_header` 会将其转换为 `Response`，因此处理器返回类型应写作 `laravel::Result<Response>`：

```rust
pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Response> {
    let post = create!(Post { user: &user, ..input }).await?;

    let location = route!(posts::show, &post)?;

    Ok(Created(post).with_header("location", location))
}
```

<a name="status-codes-and-headers"></a>
### 状态码与响应头

有时处理器需要返回 `200 OK` 以外的状态码，例如将后台导出任务入队后返回 `202 Accepted`。只需将状态码与响应体组成元组返回即可：

```rust
use laravel::prelude::*;

pub async fn export() -> (StatusCode, &'static str) {
    // 将导出任务加入队列...

    (StatusCode::ACCEPTED, "Your export is being prepared.")
}
```

你也可以对任意响应调用 `with_status` 来修改状态码（传入 `StatusCode` 或数字状态码均可）。在 `View` 和 `Page` 上调用 `with_status` 会保留其原有的具体类型：

```rust
pub async fn readiness() -> Response {
    "Database unavailable".with_status(StatusCode::SERVICE_UNAVAILABLE)
}
```

若要为任意响应附加响应头，请调用 `with_header`；若要一次附加多个响应头，请调用 `with_headers`。新附加的响应头会覆盖同名的已有响应头，包括视图默认的 `Content-Type`：

```rust
use laravel::prelude::*;
use laravel::view::View;

pub async fn feed() -> View {
    view("feed", data! {}).with_header("content-type", "application/rss+xml")
}

pub async fn show() -> View {
    view("reports.show", data! {}).with_headers([
        ("cache-control", "no-store"),
        ("x-frame-options", "DENY"),
    ])
}
```

当处理器的不同分支返回不同类型的响应时，Rust 要求处理器必须返回单一类型。此时请将返回类型设为 `Response`，并在每个分支上调用 `.into_response()`；如果处理器内还使用了 `?`，则返回 `laravel::Result<Response>` 并用 `Ok(..)` 包裹每个分支：

```rust
use laravel::prelude::*;

pub async fn show(request: Request) -> Response {
    let report = json!({ "title": "Q3 Sales", "total": 1_200 });

    if request.wants_json() {
        return Json(report).into_response();
    }

    view("reports.show", data! { report }).into_response()
}
```

<a name="cookies"></a>
### Cookie

有时处理器需要在用户浏览器中保存一个小值（例如用户偏好的配色主题）。你可以使用 `with_cookie` 为任何传出响应附加 Cookie，并使用 `without_cookie` 让 Cookie 提前过期：

```rust
use laravel::prelude::*;

pub async fn update_theme() -> Redirect {
    Redirect::back().with_cookie(("theme", "dark"))
}

pub async fn forget_theme() -> Redirect {
    Redirect::back().without_cookie("theme")
}
```

关于 Cookie 有效期、属性以及 Laravel 如何加密 Cookie 的更多细节，请参阅 [Cookie 指南](cookies.md)。

<a name="redirects"></a>
## 重定向

在保存表单或完成某项操作后，通常会将用户重定向到另一个页面，而不是直接渲染当前页。要重定向到某个路径或完整 URL（如支付服务商的收银台页面），请返回 `Redirect::to`；要将用户送回上一页，请返回 `Redirect::back()`：

```rust
use laravel::prelude::*;

pub async fn dashboard() -> Redirect {
    Redirect::to("/home/dashboard")
}

pub async fn update() -> Redirect {
    // 保存用户设置...

    Redirect::back()
}
```

当提交的表单无效时，你无需手动重定向回上一页，[表单验证](validation.md#validation-responses)会自动将用户重定向回表单并附带验证错误及之前的输入。

<a name="redirecting-to-routes"></a>
### 重定向到路由

若要重定向到应用中的某条路由，请将[其处理器](routing.md#routes-are-identified-by-their-handlers)传给 `redirect!` 宏（已包含在 [prelude](prelude.md) 中）。路由参数的传法与 [`route!`](urls.md#route-parameters) 完全一致：无参数路由只需传入处理器，有参数时可按位置传入模型等参数，也可按 `key = value` 命名传入。下面这个处理器根据 [`NewPost`](#created-and-no-content) 表单创建文章，并重定向到新文章页面：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

若要在重定向时附带查询参数（如当前激活的标签页或过滤条件），可以直接传入命名参数，或者链式调用 `with_query` 传入任意 `Serialize` 值（如键值对数组或结构体）。若要让页面跳转到目标页的特定锚点（例如文章的评论区），请链式调用 `with_fragment`。例如，下面的代码会重定向到 `/posts/42?tab=comments#reply`：

```rust
redirect!(posts::show, &post)
    .with_query([("tab", "comments")])
    .with_fragment("reply")
```

如果需要使用函数而非宏，请直接调用 `Redirect::route(handler, params)`。

<a name="redirecting-with-flashed-session-data"></a>
### 携带闪存 Session 数据重定向

重定向到新页面时经常需要同时[向 Session 闪存数据](session.md#flash-data)，例如显示一条提示表单已保存的横幅。只需在重定向后链式调用 `with`，即可为下一个请求闪存一个值：

```rust
use laravel::prelude::*;

pub async fn update() -> Redirect {
    // 更新用户资料...

    Redirect::back().with("status", "Profile updated!")
}
```

闪存的值仅在紧接着的下一次请求中有效，视图中可以通过 [`session("status")`](templates.md#session-data) 读取它。由于 `with` 将数据存储在 Session 中，它仅在 `web` 中间件组下的路由中生效。

从 Inertia 处理器中重定向时，请改用 [`inertia::flash`](inertia.md#flash-data)，这样目标页面就能在其 `flash` 字段中收到该消息。Inertia 页面只有在你通过 prop 传递时（例如[共享某个 Session 键](inertia.md#expired-pages)）才能读取到 `Redirect::with` 写入的值。

<a name="redirecting-to-the-intended-page"></a>
### 重定向到预期页面

当未登录访客访问需要认证的页面时，[`Authenticate`](authentication.md#redirecting-guests) 会将原请求 URL 存入 Session 并将其引导至登录页。用户登录成功后，调用 `Redirect::intended` 即可将其送回最初请求的页面；如果 Session 中没有记录预期 URL，则会回退到你指定的默认路由：

```rust
use laravel::prelude::*;

pub async fn store() -> Redirect {
    // 完成用户登录...

    Redirect::intended(dashboard::show, ())
}
```

<a name="redirect-status-codes"></a>
### 重定向状态码

重定向默认返回 `302 Found` 状态码。如需其他状态码，可以向 `status` 传入数字或 `StatusCode`，或调用 `permanent` 返回 `301 Moved Permanently` 永久重定向：

```rust
Redirect::to("/login").status(303);
Redirect::to("/new-home").permanent();
```

如果应用使用了 Inertia，在 `PUT`、`PATCH` 和 `DELETE` 请求之后，Laravel 会[自动将 `302` 重定向转换为 `303`](inertia.md#redirects)，因此你无需手动设置状态码。

<a name="files"></a>
## 文件响应

有些文件（如仅限所有者查看的发票和报表）不应公开访问。在校验用户具备权限后，你可以直接从处理器返回磁盘上的文件 `File`。

<a name="file-downloads"></a>
### 文件下载

若要提示用户浏览器下载文件，请传入文件路径返回 `File::download`。除非你通过 `name` 指定了其他名称，否则浏览器会按文件在磁盘上的原名保存：

```rust
use laravel::http::File;

pub async fn report() -> File {
    File::download("storage/reports/q3.pdf").name("Q3 Report.pdf")
}
```

<a name="file-responses"></a>
### 直接展示文件

若要直接在浏览器中预览展示文件（如图片或 PDF）而不是触发下载，请返回 `File::new`：

```rust
use laravel::http::File;
use laravel::prelude::*;

pub async fn invoice(Params(id): Params<u64>) -> File {
    File::new(format!("storage/invoices/{id}.pdf"))
}
```

无论是 `File::download` 还是 `File::new`，Laravel 都会根据文件扩展名自动设置 `Content-Type` 响应头，并支持条件请求与范围请求（Range requests），让浏览器能够缓存文件并支持断点续传。如果磁盘上不存在该文件，Laravel 会返回 `404`。相对路径会相对于应用的[基础路径](configuration.md#the-base-path)而非进程当前工作目录进行解析。

> [!WARNING]
> 切勿直接根据不可信的用户输入（例如请求中的原始文件名）拼接 `File` 路径。包含 `..` 或前导 `/` 的路径可能会让用户读取磁盘上的任意文件。请改用强类型 ID、从数据库查询路径，或通过[文件存储磁盘](filesystem.md)提供文件访问。

如果存储的文件没有扩展名，请使用 `content_type` 显式指定内容类型：

```rust
pub async fn avatar(Params(id): Params<u64>) -> File {
    File::new(format!("storage/avatars/{id}")).content_type("image/png")
}
```

如果你仅为本次响应在磁盘上生成了一个临时文件（例如一次性导出），可以调用 `delete_after_send`，让 Laravel 在发送完成后自动删除该文件：

```rust
pub async fn export() -> File {
    File::download("storage/exports/tmp-users.csv")
        .name("users.csv")
        .delete_after_send()
}
```

> [!NOTE]
> `public` 目录中的静态文件无需定义路由即可由 Laravel 直接提供服务。`File` 专用于需要由路由鉴权后才提供访问的私有文件。

<a name="downloads-of-generated-content"></a>
### 下载动态生成的内容

有时你想将动态生成的内容（例如 CSV 导出）直接作为下载返回，而不必先在磁盘上写入临时文件。只需传入文件名和内容返回 `Download`，Laravel 会根据文件名自动设置内容类型：

```rust
use laravel::http::Download;

use crate::models::User;

pub async fn export() -> laravel::Result<Download> {
    let users = User::all().await?;

    let mut csv = String::from("name,email\n");

    for user in users {
        csv.push_str(&format!("{},{}\n", user.name, user.email));
    }

    Ok(Download::new("users.csv", csv))
}
```

对于大规模数据导出，把整个文件攒在内存中并不现实。当生成数据块的过程可能失败时（例如使用模型的 `cursor` 逐行读取），请将数据块[流](#streamed-responses)传给 `Download::try_stream`，Laravel 会在每块数据产出时立即发送给客户端：

```rust
use laravel::http::Download;
use laravel::stream::StreamExt;

use crate::models::User;

pub async fn export() -> Download {
    let rows = User::query()
        .cursor()
        .map(|row| row.map(|user| format!("{},{}\n", user.name, user.email)));

    Download::try_stream("users.csv", rows)
}
```

如果数据块流本身不会失败，请改用 `Download::stream`。

<a name="streamed-responses"></a>
## 流式响应

有些响应需要较长时间才能生成完，比如逐个 token 输出的 AI 模型回复，或者部署过程的实时日志。与其等到全部内容就绪，不如使用流式响应，在每个数据块可用时立即推送给客户端。

若要从异步闭包中流式发送数据块，请返回 `Streamed::channel`。该闭包会在处理器返回后开始运行，并通过 `sender.send` 发送数据块：

```rust
use laravel::http::Streamed;

pub async fn deploy() -> Streamed {
    Streamed::channel(async |sender| {
        for step in ["Building", "Migrating", "Done"] {
            // 执行步骤...

            sender.send(format!("{step}\n")).await?;
        }

        Ok(())
    })
}
```

一旦客户端断开连接，`sender.send` 就会失败，因此 `?` 会干净地中止闭包执行。如果闭包返回其他错误，Laravel 会[上报](errors.md#reporting-errors)该错误并立即中断响应流，让客户端能够察觉数据流被提前截断。

流式响应默认使用 `text/plain`。如需发送其他内容类型，请链式调用 `content_type`：

```rust
pub async fn answer() -> Streamed {
    Streamed::channel(async |sender| {
        sender.send("# Summary\n\n").await?;
        sender.send("Here is the streamed Markdown reply.").await?;

        Ok(())
    })
    .content_type("text/markdown")
}
```

> [!NOTE]
> Laravel 会在处理器返回后、开始发送响应体之前保存 Session。因此，所有对 [Session](session.md) 的修改都必须在返回流式响应之前于处理器中完成，而不要写在生产者闭包内部。

如果你手头已经有了一个不会失败的字节流或字符串流（或者使用 `stream!` 构建），可以直接传给 `Streamed::new`。`laravel::stream` 模块重导出了常用的流工具，包括提供 `map` 和 `filter` 等方法的 `StreamExt`，以及用于通过 `yield` 构建异步流的 `stream!` 和 `try_stream!` 宏。

在前端，你可以使用 `@laravel/stream-react` 或 `@laravel/stream-vue` 提供的 `useStream` Hook 来消费流式响应。请先安装对应前端框架的扩展包：

```shell
npm install @laravel/stream-react
```

`useStream` 发送的是 `POST` 请求，因此需要在 `src/routes/web.rs` 中用 `route.post` 注册路由，如 `route.post("/deploy", deploys::deploy)`。该 Hook 会自动从 `web` 组设置的 `XSRF-TOKEN` Cookie 中读取 CSRF 令牌；调用 `send` 后，收到的每个数据块都会自动追加到 `data` 中：

```tsx
import { useStream } from "@laravel/stream-react";

export default function Deploy() {
    const { data, isFetching, isStreaming, send } = useStream("/deploy");

    return (
        <div>
            <pre>{data}</pre>
            {isFetching && <p>Connecting...</p>}
            <button onClick={() => send({})} disabled={isStreaming}>
                Deploy
            </button>
        </div>
    );
}
```

<a name="streamed-json-responses"></a>
### 流式 JSON 响应

当需要以 JSON 返回超大列表（例如数据库中的全部用户）时，一次性将整个列表加载到内存中既缓慢又耗费资源。此时可以改用 `JsonStream`，它会在每条记录到达时立即序列化并发送出去。

对于可能失败的流（如逐行从数据库读取记录的模型查询 `cursor`），请使用 `JsonStream::try_new`。默认情况下，`JsonStream` 会将元素作为 JSON 数组发送：

```rust
use laravel::http::JsonStream;

use crate::models::User;

pub async fn users() -> JsonStream {
    JsonStream::try_new(User::query().cursor()) // [{"id":1,...},...]
}
```

如果希望将数组包裹在 JSON 对象的某个顶层键下，请链式调用 `key`：

```rust
pub async fn users() -> JsonStream {
    JsonStream::try_new(User::query().cursor()).key("users") // {"users":[{"id":1,...},...]}
}
```

如果查询中途失败，Laravel 会[上报](errors.md#reporting-errors)错误并立即中断响应，这样客户端看到的是不完整的 JSON，而不会误以为列表已完整结束。如果流不会失败，请改用 `JsonStream::new`。若想自行构建可能失败的流而不依赖查询游标，可以使用 `laravel::stream` 中的 `try_stream!`，在流函数体内直接使用 `?` 并在每项就绪时 `yield` 出去。

在前端，`@laravel/stream-react` 或 `@laravel/stream-vue` 中的 `useJsonStream` Hook 会读取流式响应，并在流结束时解析 JSON：

```tsx
import { useJsonStream } from "@laravel/stream-react";

type User = {
    id: number;
    name: string;
    email: string;
};

export default function Users() {
    const { data, send } = useJsonStream<{ users: User[] }>("/users");

    return (
        <div>
            <ul>
                {data?.users.map((user) => (
                    <li key={user.id}>{user.name}</li>
                ))}
            </ul>
            <button onClick={() => send({})}>Load Users</button>
        </div>
    );
}
```

<a name="event-streams"></a>
### 事件流（SSE）

当服务端发生状态变化需要实时推送到页面时（例如任务实时进度或列表中新增的任务），可以返回 `EventStream` 来发送服务端推送事件（Server-Sent Events，`text/event-stream`）。向 `EventStream::channel` 传入一个异步闭包，每次推送事件时调用 `sender.send(...)`，并用 `?` 处理错误。发送的每个值可以是纯文本、`Json`、`Html` 或视图，Laravel 默认以 `update` 事件名发送：

```rust
use laravel::http::sse::EventStream;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

use crate::models::Export;

pub async fn progress(mut export: Export) -> EventStream {
    EventStream::channel(async move |sender| {
        loop {
            sender.send(Json(json!({ "percent": export.percent }))).await?;

            if export.percent >= 100 {
                break;
            }

            task::sleep(1.seconds()).await;

            let Some(updated) = Export::find(export.id).await? else {
                break;
            };

            export = updated;
        }

        Ok(())
    })
}
```

客户端断开连接时 `sender.send` 会失败，`?` 会干净地退出闭包。如果闭包返回其他错误，Laravel 会[上报](errors.md#reporting-errors)错误并直接终止事件流，不再发送最终的 `</stream>` 结束事件。

如果希望为事件指定自定义名称以便浏览器单独监听，可以用 `Event` 包裹数据：

```rust
use laravel::http::sse::Event;

sender.send(Event::new("export-progress", Json(json!({ "percent": export.percent })))).await?;
```

如果你已经有了一个不会失败的 `Stream`（例如经过 `StreamExt::map` 转换的 [Redis 订阅流](redis.md#pubsub)），可以直接传给 `EventStream::new`。

在前端，`@laravel/stream-react` 或 `@laravel/stream-vue` 提供的 `useEventStream` Hook 会监听 `update` 事件，并在每条事件到达时更新 `message`：

```tsx
import { useEventStream } from "@laravel/stream-react";

export default function Progress() {
    const { message } = useEventStream("/progress");

    return <div>{message}</div>;
}
```

当事件流推送完毕时，Laravel 会发送一条内容为 `</stream>` 的最终 `update` 事件，以便 `@laravel/stream` Hooks 获知流已结束。如果你使用浏览器原生的 `EventSource` API 手动消费事件流，请在收到 `</stream>` 时主动关闭连接，防止浏览器自动重连：

```js
const source = new EventSource("/progress");

source.addEventListener("update", (event) => {
    if (event.data === "</stream>") {
        source.close();

        return;
    }

    console.log(event.data);
});
```

你可以使用 `end_with` 自定义结束事件，或者用 `without_end_event` 省略结束事件：

```rust
EventStream::new(events).end_with(Event::new("done", "complete"));

EventStream::new(events).without_end_event();
```

在没有事件到达的空闲期间，Laravel 会每隔 15 秒发送一条注释心跳，防止代理服务器断开连接。

<a name="responses-of-your-own"></a>
## 自定义响应类型

如果应用中的多个处理器都返回同一类响应，你可以为其封装一个实现了 `IntoResponse` 的自定义类型。例如，一个将后台任务入队的 API 可以定义一个 `Accepted` 类型，将载荷序列化为 JSON 并附带 `202 Accepted` 状态码：

```rust
use laravel::prelude::*;

pub struct Accepted<T>(pub T);

impl<T: Serialize> IntoResponse for Accepted<T> {
    fn into_response(self) -> Response {
        (StatusCode::ACCEPTED, Json(self.0)).into_response()
    }
}
```

此后处理器就可以直接返回 `Accepted(job)`；并且由于 `Accepted` 实现了 `IntoResponse`，它还自动获得了 `with_header`、`with_headers`、`with_cookie` 和 `without_cookie` 方法。

<a name="testing"></a>
## 测试

要测试路由返回的响应，可以通过测试 `Application` 发送请求，并在响应上链式调用断言。例如，下面两个测试分别验证 `/feed` 返回 RSS 内容类型，以及 `/dashboard` 重定向到 `/home/dashboard`：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_feed_is_rss(app: Application) {
    app.get("/feed")
        .await
        .assert_ok()
        .assert_header("content-type", "application/rss+xml");
}

#[laravel::test]
async fn the_old_dashboard_redirects(app: Application) {
    app.get("/dashboard").await.assert_redirect_to("/home/dashboard");
}
```

有关断言状态码、响应头、Cookie、重定向和 JSON 响应的更多方法，请参阅测试指南中的[可用断言](testing.md#available-assertions)一节；如果想进一步检查重定向后的目标页面，请参阅[跟随重定向](testing.md#following-redirects)。
