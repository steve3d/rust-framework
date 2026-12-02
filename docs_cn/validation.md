# 表单验证

- [简介](#introduction)
- [验证快速入门](#validation-quickstart)
    - [定义输入](#typed-input)
    - [处理请求](#handling-the-request)
    - [可选字段](#optional-fields)
    - [请求可能省略的字段](#fields-a-request-may-leave-out)
    - [枚举与 ID 字段](#enum-and-id-fields)
    - [转换输入字段](#transforming-input-fields)
    - [在字段首次失败时停止](#bail)
    - [验证响应](#validation-responses)
- [显示错误与旧输入](#errors-and-old-input)
    - [包含多个表单的页面](#pages-with-several-forms)
- [来自请求的授权与规则](#request-hooks)
    - [授权请求](#authorizing-the-request)
    - [从请求中添加规则](#adding-rules-from-the-request)
- [在处理函数中验证](#validating-in-a-handler)
    - [在验证后添加错误](#adding-errors-after-validation)
- [在请求之外验证](#validating-outside-a-request)
- [忽略无效值的过滤器](#lenient-input)
- [可用规则](#rules)
    - [文本与选项](#text-and-choices)
    - [数字](#numeric-bounds)
    - [日期与时间](#calendar-dates)
    - [格式](#formats)
    - [存在性与接受度](#presence-and-acceptance)
    - [数据库记录](#database-records)
    - [密码](#passwords)
    - [当前密码](#current-password)
    - [文件](#files)
- [条件规则](#conditional-rules)
- [嵌套对象](#nested-objects)
- [验证列表](#validating-lists)
    - [包含与唯一性](#contains-and-distinct)
- [自定义消息与标签](#custom-messages-and-labels)
- [自定义规则](#custom-rules)
    - [异步检查](#async-rules)
- [测试](#testing)

<a name="introduction"></a>
## 简介

表单验证（Validation）让你在使用应用接收到的输入之前对其进行检查。例如，注册表单必须带有邮箱地址，而 API 客户端不能订购 `-3` 件商品。在 Laravel 中，你将预期的输入描述为一个 Rust 结构体，并在其字段上添加规则。只有当输入通过所有规则时，处理函数才会接收到该结构体。如果未通过，Laravel 会将用户重定向回表单页面并显示需要修正的内容；如果是 API 客户端，则会收到列出错误的 JSON 响应。

Laravel 内置了针对文本、数字、日期、格式（如邮箱地址）、文件和数据库记录的验证规则，你也可以编写自己的规则。为了了解各部分如何协同工作，让我们来看一个完整的表单验证示例。

<a name="validation-quickstart"></a>
## 验证快速入门

例如，假设你的应用允许用户撰写博客文章。在 `src/routes/web.rs` 中，一条路由显示新文章表单，另一条路由在用户提交表单后保存文章：

```rust
use laravel::prelude::*;

use crate::http::handlers::posts;

pub fn routes(route: &mut Router) {
    route.get("/posts/create", posts::create);
    route.post("/posts", posts::store);
}
```

<a name="typed-input"></a>
### 定义输入

接下来，在存放文章处理函数的模块中，将表单输入描述为一个结构体。使用 `#[laravel::input(fills = Post)]` 标记该结构体，这会为其派生 `Deserialize` 和 `Validate`，并允许你将其保存到 `Post` 模型中。然后在 `#[validate(...)]` 属性中为每个字段设置规则：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input(fills = Post)]
#[validate(anyone)]
pub struct StorePost {
    #[validate(required, max_length(255), unique(Post::title))]
    title: String,
    #[validate(required)]
    body: String,
}
```

Laravel 会按你编写的顺序检查每个字段的规则。要了解更多可用的规则，请参阅[可用规则](#rules)。

`#[validate(anyone)]` 表示任何能够访问该路由的人都可以提交该表单。你从请求中验证的每个类型都必须声明谁可以提交它。因此，如果一个处理函数验证的类型没有 `anyone`、`authenticated` 或 [`authorize` 函数](#authorizing-the-request)，将无法通过编译。为了聚焦规则本身，本页后面的规则示例省略了此属性，但你自己的类型需要加上它。

`String` 字段仅接受文本，而诸如 `u32` 之类的数字字段仅接受符合其范围的数字，因此你无需为类型本身额外编写规则。

<a name="handling-the-request"></a>
### 处理请求

现在，在你的 `store` 处理函数中接收一个 `Valid<T>` 参数。它必须是处理函数的最后一个参数，因为它会读取请求体：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::Post;

pub async fn store(Valid(form): Valid<StorePost>) -> laravel::Result<Redirect> {
    let post = create!(Post { ..form }).await?;

    Ok(redirect!(show, post.id))
}
```

你的 `store` 处理函数仅在输入符合结构体且通过所有规则时才会运行。如果不通过，Laravel 会将用户连同错误信息一起送回表单，你的处理函数根本不会执行。

<a name="saving-the-input-to-a-model"></a>
`fills = Post` 使 `StorePost` 成为 `Post` 模型的填充结构体（fill struct）。它的每个字段都会填充同名的 `Post` 列，而 `create!` 末尾的 `..form` 会将这些字段复制到新文章中。填充结构体也限定了请求唯一允许写入的列。Laravel 会忽略结构体中未声明的任何提交字段，因此用户无法向表单添加 `is_admin=1` 来修改你从未展示给他们的列。要了解更多，请参阅模型指南的[填充结构体](models.md#fill-structs)章节。

<a name="reading-the-request-with-the-input"></a>
`Valid<T>` 和 `Request` 都会读取请求体，因此处理函数不能同时接收这两者。如果你的处理函数同时需要请求对象，请改用 `ValidRequest<T>` 作为最后一个参数。它会像 `Valid<T>` 一样验证 `T`，其 `into_parts` 方法会返回输入和请求对象。例如，如果你的 `posts` 表有一个用于拦截垃圾信息的 `ip_address` 列，下面这个处理函数会记录每篇文章的来源地址：

```rust
use laravel::validation::ValidRequest;

pub async fn store(input: ValidRequest<StorePost>) -> laravel::Result<Redirect> {
    let (form, request) = input.into_parts();

    let post = create!(Post { ip_address: request.ip().to_string(), ..form }).await?;

    Ok(redirect!(show, post.id))
}
```

如果你只需要读取输入，则无需调用 `into_parts`。你可以直接通过 `ValidRequest` 读取输入字段（例如 `input.title`），其 `request` 方法则会返回请求对象。

<a name="optional-fields"></a>
### 可选字段

如果用户可以留空某个字段（例如文章的计划发布日期），请将该字段声明为 `Option`。Laravel 默认的 `TrimStrings` 和 `ConvertEmptyStringsToNull` [中间件](middleware.md)会在验证运行前将空文本输入转换为 `null`，而 `Option` 字段会将 `null` 接收为 `None`。如果用户确实填写了该字段，该字段的其他规则仍会检查其值：

```rust
#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(date)]
    publish_on: Option<laravel::time::civil::Date>,
}
```

常规规则（如 `max_length` 和 `date`）会跳过缺失字段和空白字符串。它们仅在可空字段（如 `Option`）上跳过 `null`。当空值应当失败时，请加上 `required`。

<a name="fields-a-request-may-leave-out"></a>
### 请求可能省略的字段

`Option` 字段无法区分请求中省略的字段和发送为空的字段。HTML 表单会发送每个字段，所以通常没问题。但 JSON `PATCH` 请求或仅发送变更字段的 Inertia 表单会省略用户未触碰的字段。在这些场景中，缺失字段通常意味着“保持当前值”，而 `null` 意味着“清除它”。

请将这些字段声明为 `Sometimes<T>`。请求省略的字段会解码为 `Sometimes::Missing`，验证会跳过它的所有规则（包括 `required`）。请求发送的字段会解码为 `Sometimes::Present`，其规则照常运行：

```rust
use laravel::validation::Sometimes;

#[laravel::input]
#[validate(authenticated)]
pub struct EditProfile {
    #[validate(required, max_length(255))]
    pub name: Sometimes<String>,
    #[validate(max_length(1000))]
    pub bio: Sometimes<Option<String>>,
}
```

| 请求内容 | `name` | `bio` |
| --- | --- | --- |
| 省略两个字段 | `Missing` | `Missing` |
| 发送 `name` 为 `"Taylor"` | `Present("Taylor")` | `Missing` |
| 发送 `bio` 为 `null` 或空白 | `Missing` | `Present(None)` |
| 发送 `name` 为 `null` 或空白 | 失败：“The name field is required.” | `Missing` |

因此，`Sometimes` 字段上的 `required` 意味着“如果发送了，则不能为空”。请求发送的 `Sometimes<String>` 字段即使没有 `required` 也必须包含文本。若要允许已发送的字段为空，请像 `bio` 一样将其声明为 `Sometimes<Option<String>>`。

在处理函数中，可以对字段进行模式匹配或使用其辅助方法。`present()` 以 `Option` 形式返回发送的值，`is_missing()` 判断请求是否省略了该字段，而 `is_null()` 判断 `Sometimes<Option<T>>` 字段是否发送为空。当你将[填充结构体](#saving-the-input-to-a-model)保存到模型时，Laravel 会跳过所有 `Missing` 字段，使这些列保持当前值。要了解更多，请参阅模型指南的[仅更新请求发送的字段](models.md#updating-only-the-fields-a-request-sends)章节。

<a name="enum-and-id-fields"></a>
### 枚举与 ID 字段

表单经常提供一组固定选项，例如新文章是存为草稿还是立即发布。要接收这些选项之一，请将字段声明为你自己的枚举并为其派生 `Enum`，就像为[枚举列](models.md#enum-columns)所做的那样。该字段随后仅接受各变体的 Serde 名称，因此配合 `#[serde(rename_all = "snake_case")]` 时，`visibility=published` 会解码为 `Visibility::Published`，而 `visibility=archived` 会验证失败：

```rust
use laravel::prelude::*;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Visibility {
    Draft,
    Published,
}

#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255))]
    title: String,
    visibility: Visibility,
}
```

诸如 `one_of` 和 `distinct` 之类的规则按变体的 Serde 名称进行比较，因此请写 `one_of("draft")` 而不是变体的 Rust 名称。

有些应用会将 ID 包装在自己的类型中，以防将 `CategoryId` 误传给需要 `UserId` 的地方。为这类包装类型派生 `Newtype`，字段即可接收并验证与其内部类型相同的输入：

```rust
#[derive(Clone, Copy, Debug, Deserialize, Newtype)]
pub struct CategoryId(i64);

#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(min_value(1))]
    category_id: CategoryId,
}
```

<a name="transforming-input-fields"></a>
### 转换输入字段

有时你希望在验证或存储之前先规范化字段的大小写，例如将邮箱地址转为小写，以便无论用户如何输入都能匹配数据库的唯一索引；或者将国家代码和优惠码转为大写。你可以在输入或查询结构体上的任意字符串字段添加 `#[transform(lowercase)]` 或 `#[transform(uppercase)]`：

```rust
use laravel::prelude::*;

use crate::models::User;

#[laravel::input(fills = User)]
#[validate(anyone)]
pub struct RegisterUser {
    #[validate(required, max_length(255))]
    name: String,
    #[transform(lowercase)]
    #[validate(required, email, unique(User::email))]
    email: String,
    #[transform(uppercase)]
    #[validate(required, min_length(2), max_length(2))]
    country: String,
}
```

Laravel 会在请求绑定到结构体时立即运行 `#[transform(..)]`，早于验证规则、动态 `rules` 钩子和你的处理函数看到该值。如果用户提交 `Taylor@Example.com`，`unique` 规则会在数据库中查询 `taylor@example.com`，你的处理函数也会收到 `taylor@example.com`。当浏览器表单验证失败时，旧输入仍保留用户最初输入的内容。

`#[transform(..)]` 适用于 `String` 字段、围绕 `String` 的 `Newtype` 包装类型，以及持有字符串的 `Option`、`Sometimes`、`Box`、`Vec`、集合和映射字段。它会在 `Valid<T>`、`ValidRequest<T>`、`request.parse()`、`request.json()` 和 `Query<T>` 中生效。若要跨所有请求转换字段（无论由哪个结构体绑定），请改用带有 [`transform_input`](requests.md#transforming-input) 的中间件。

<a name="bail"></a>
### 在字段首次失败时停止

有时你希望在字段首次失败后就停止检查该字段，例如当标题已经过长时跳过数据库查询。为此，请在字段规则中添加 `bail`。在下面这个示例中，如果标题超过 255 个字符，`unique` 规则将不会查询数据库：

```rust
#[validate(bail, required, max_length(255), unique(Post::title))]
title: String,
```

`bail` 仅停止其所在字段的检查。其他字段会继续验证，因此用户仍能看到所有需要修正的字段。当诸如 `required` 之类的[存在性规则](#presence-and-acceptance)失败时，即使没有 `bail`，Laravel 也会跳过该字段的其余规则。

<a name="validation-responses"></a>
### 验证响应

当验证失败时，Laravel 会根据请求类型作出响应：

- 位于 `web` 路由组中的浏览器表单会收到返回上一页的重定向响应。错误信息和提交的输入会存入 Session 会话，以便表单[显示它们](#errors-and-old-input)。
- [Inertia](inertia.md#validation-errors) 表单会收到同样的重定向，页面会在其 `errors` prop 中收到错误信息。
- 期望 JSON 的请求，或位于 `api` 路由组中的路由，会收到包含错误列表的 `422 Unprocessable Content` JSON 响应。
- 访问无 Session 会话路由的浏览器请求无法通过重定向传递错误，因此会直接收到 `422` 错误页面。

JSON 响应包含一个带有第一条错误及剩余错误数量的 `message` 字段，以及一个包含各字段消息的 `errors` 对象。嵌套字段在键中使用点号分隔：

```json
{
    "message": "The title field is required. (and 1 more error)",
    "errors": {
        "title": ["The title field is required."],
        "author.name": ["The author.name field is required."]
    }
}
```

<a name="errors-and-old-input"></a>
## 显示错误与旧输入

当 Web 路由上的验证失败时，Laravel 会将用户连同验证错误重定向回原页面，以便你的页面在每个字段旁或在表单顶部摘要中显示它们。

#### Inertia

如果你的应用使用 [Inertia](inertia.md#validation-errors)，Laravel 会自动填充页面的 `errors` prop，同时完整保留用户的输入。Inertia 的 `<Form>` 组件通过其渲染 prop 暴露 `errors`，因此你可以显示单个字段的消息或遍历表单上的每一条错误：

```tsx
import { Form } from "@inertiajs/react";

export default function CreatePost() {
    return (
        <Form action="/posts" method="post">
            {({ errors }) => (
                <>
                    {Object.keys(errors).length > 0 && (
                        <ul className="errors">
                            {Object.entries(errors).map(([field, message]) => (
                                <li key={field}>{message}</li>
                            ))}
                        </ul>
                    )}

                    <label htmlFor="title">Title</label>
                    <input id="title" name="title" />
                    {errors.title && <p className="error">{errors.title}</p>}
                </>
            )}
        </Form>
    );
}
```

#### MiniJinja

使用 MiniJinja 渲染服务端模板时，Laravel 会将错误和提交的输入闪存到 Session 会话中供下一次请求使用。使用 `error` 读取字段的第一条错误，并使用 `old` 将用户输入的内容填回字段（传入默认值作为第二个参数用于初次渲染）：

```html
<!-- resources/views/posts/create.html -->

<label for="title">Title</label>
<input id="title" name="title" value="{{ old('title', '') }}">

{% if error('title') %}
    <p class="error">{{ error('title') }}</p>
{% endif %}
```

你的视图还会收到一个按字段键名索引的 `errors` 映射，因此 `errors.title` 保存了标题的所有错误消息。要在表单上方列出每条消息，请遍历该映射：

```html
{% if errors %}
    <ul class="errors">
        {% for field, messages in errors|items %}
            {% for message in messages %}
                <li>{{ message }}</li>
            {% endfor %}
        {% endfor %}
    </ul>
{% endif %}
```

要查看显示错误的完整表单，请参阅模板指南的[验证错误与旧输入](templates.md#validation-errors-and-old-input)章节。

如果你需要在处理函数中获取旧输入，[`request.old::<String>("title")`](requests.md#old-input) 会按你指定的类型返回提交的值。它接受点号路径（如 `author.name`），当字段未提交或类型不匹配时返回 `None`。

旧输入绝不会包含密码或上传的文件，因此用户需要重新输入这些内容。Laravel 会剔除已验证类型中的所有 [`Password`](hashing.md#password-fields) 字段，以及所有名为 `password`、`password_confirmation` 或 `current_password` 的字段。要将其他字段排除在 Session 会话之外，请使用 [`dont_flash`](errors.md#keeping-input-out-of-old-input) 列出它们。

<a name="pages-with-several-forms"></a>
### 包含多个表单的页面

当一个页面上有两个包含相同字段的表单时（例如登录表单和注册表单都有 `email` 字段），请在每个输入类型上为表单命名以区分它们的错误：

```rust
use laravel::hash::Password;

#[laravel::input]
#[validate(anyone, form = "login")]
pub struct Login {
    #[validate(required, email)]
    email: String,
    #[validate(required)]
    password: Password,
}
```

#### Inertia

Inertia 页面会在表单名称下接收命名表单的错误，例如 `errors.login.email`。将 `errorBag` 传给 `<Form>`，使其 `errors` 渲染 prop 自动限定在该表单的作用域内：

```tsx
import { Form } from "@inertiajs/react";

export default function LoginForm() {
    return (
        <Form action="/login" method="post" errorBag="login">
            {({ errors }) => (
                <>
                    {Object.keys(errors).length > 0 && (
                        <ul className="errors">
                            {Object.entries(errors).map(([field, message]) => (
                                <li key={field}>{message}</li>
                            ))}
                        </ul>
                    )}

                    <label htmlFor="email">Email</label>
                    <input id="email" name="email" type="email" />
                    {errors.email && <p className="error">{errors.email}</p>}
                </>
            )}
        </Form>
    );
}
```

#### MiniJinja

在 MiniJinja 模板中，将表单名称传给 `error` 即可读取该表单的消息。`errors` 映射仅保存未命名表单的错误：

```html
{% if error("email", form="login") %}
    <p class="error">{{ error("email", form="login") }}</p>
{% endif %}
```

所有命名表单的错误也都在 `form_errors` 中，按表单名称索引。使用 `form_errors.login` 列出 `login` 表单的所有错误，或使用 `form_errors.login.email` 列出单个字段的消息：

```html
{% if form_errors.login %}
    <ul class="errors">
        {% for field, messages in form_errors.login|items %}
            {% for message in messages %}
                <li>{{ message }}</li>
            {% endfor %}
        {% endfor %}
    </ul>
{% endif %}
```

#### 限定处理函数错误的作用域

你的处理函数在验证后返回的错误（例如使用 [`invalid!`](#adding-errors-after-validation)）会自动限定在同一个命名表单的作用域内。例如，由于下面的处理函数接收 `Valid<Login>`，当 `auth.attempt` 拒绝无效凭据时，该错误会出现在 Inertia 页面的 `errors.login.email` 下以及 MiniJinja 模板的 `error("email", form="login")` 中：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;

pub async fn login(
    auth: Auth<User>,
    Valid(form): Valid<Login>,
) -> laravel::Result<Redirect> {
    auth.attempt(&form.email, &form.password).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

当页面上的多个表单提交同一个输入类型时（例如每条评论下方的回复表单），请改为使用隐藏的 `_form` 字段为每个表单命名，如 `<input type="hidden" name="_form" value="reply-7">` 。如果请求为同样带有名称的类型发送了 `_form` 字段，Laravel 会使用 `_form` 字段的名称。

<a name="request-hooks"></a>
## 来自请求的授权与规则

有时表单需要的不仅仅是静态规则。例如，重命名团队的表单应当检查用户是否有权重命名它，且某条规则可能取决于发起请求的用户。为了将这类逻辑保留在表单规则旁边（而不是散落在每个接收该表单的处理函数中），请在输入类型上实现 `ValidatesRequest`。

`ValidatesRequest` 有两个函数。`authorize` 决定谁可以提交该类型，而 `rules` 添加依赖于请求的规则。`Valid<T>` 会在你的处理函数之前运行这两者。假设每个 `User` 都有 `is_admin` 标志和 `is_premium` 套餐。只有管理员可以重命名团队，且高级版团队允许更长的名称：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

#[laravel::input]
pub struct UpdateTeam {
    #[validate(required, max_length(255))]
    name: String,
}

impl ValidatesRequest for UpdateTeam {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        let admin = request
            .user::<User>()
            .await?
            .is_some_and(|user| user.is_admin);

        Ok(admin)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        let premium = request
            .user::<User>()
            .await?
            .is_some_and(|user| user.is_premium);

        Ok(rules.field("name", [Rule::max_length(if premium { 255 } else { 50 })]))
    }
}

pub async fn update(Valid(team): Valid<UpdateTeam>) -> laravel::Result<Redirect> {
    // Only admins get here, with a name that fits their plan...

    Ok(Redirect::back())
}
```

`authorize` 是必需的，而 `rules` 是可选的。如果省略 `rules`，Laravel 会使用结构体字段上声明的规则进行验证。当你编写 `rules` 时，它的 `rules` 参数已经包含了结构体上声明的规则。调用 `rules.field("name", ..)` 会向 `name` 字段追加更多规则，而不是替换现有规则。因此在这个示例中，团队名称仍必须通过结构体上的 `required` 和 `max_length(255)`，然后再通过针对用户套餐的长度限制。

只有你的处理函数直接验证的结构体需要实现 `ValidatesRequest`。嵌套结构体（[nested struct](#nested-objects)）或[列表项](#validating-lists)始终使用其自身字段上声明的规则。例如，如果团队表单还接收团队的账单地址，只有 `UpdateTeam` 需要实现 `ValidatesRequest`。Laravel 会使用 `Address` 字段上的规则检查 `billing_address`：

```rust
#[laravel::input]
pub struct UpdateTeam {
    #[validate(required, max_length(255))]
    name: String,
    billing_address: Address,
}

#[laravel::input]
pub struct Address {
    #[validate(required, max_length(255))]
    street: String,
    #[validate(required)]
    city: String,
}
```

<a name="authorizing-the-request"></a>
### 授权请求

`authorize` 在验证之前运行。如果它返回 `false`，请求会以 `403` 状态码和消息“This action is unauthorized.”失败，Laravel 不会继续验证输入。

若要告知用户拒绝请求的原因，请使用自己的消息中止请求，而不是返回 `false`：

```rust
async fn authorize(request: &Request) -> laravel::Result<bool> {
    let admin = request
        .user::<User>()
        .await?
        .is_some_and(|user| user.is_admin);

    if !admin {
        laravel::abort!(403, "Only team admins can rename a team.");
    }

    Ok(true)
}
```

对于最常见的两种情况，你可以省略编写 `authorize`：

- `#[validate(anyone)]` 允许任何人提交表单，例如联系表单或登录表单。
- `#[validate(authenticated)]` 允许任何已登录用户提交表单，例如修改密码表单。访客会收到与 [`Authenticate`](authentication.md#redirecting-guests) 中间件相同的响应：重定向到登录页面，或者对于期望 JSON 的请求返回 `401`。

```rust
#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, max_length(255))]
    name: String,
}
```

如果一个类型还需要 `rules` 函数，请自行实现 `ValidatesRequest`，而不要使用这些属性。对于任何已登录用户均可提交的表单，让 `authorize` 返回 `request.authenticated()`：

```rust
impl ValidatesRequest for UpdateProfile {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        // Add rules that depend on the request...

        Ok(rules)
    }
}
```

当 `authorize` 返回 `false` 时，访客会收到 `403` 而不是重定向到登录页。如果应当将访客重定向去登录，请为表单的路由附加 [`Authenticate`](authentication.md#protecting-routes) 中间件。

<a name="authorizing-with-a-policy"></a>
#### 使用策略授权

当由[策略](authorization.md)决定谁可以提交表单时，请直接指定策略方法而无需编写 `authorize`。对于该方法接收的每条记录，传入带有对应路由参数名的 `route("...")`：

```rust
use crate::policies::PostPolicy;

#[laravel::input]
#[validate(authorize(PostPolicy::update, route("post")))]
pub struct UpdatePost {
    #[validate(required, max_length(255))]
    title: String,
}
```

在诸如 `PUT /posts/{post}` 的路由上，Laravel 会查找文章并为当前用户检查 `PostPolicy::update`。拒绝时会返回策略的响应（例如带有其消息的 `403`）。对于不接收记录的方法，请省略参数，如 `authorize(PostPolicy::create)`。要了解更多，请参阅授权指南的[授权表单](authorization.md#authorizing-a-form)章节。

<a name="adding-rules-from-the-request"></a>
### 从请求中添加规则

有时某条规则需要 URL 中指定的记录。例如，假设客户在 `POST /products/{product}/orders` 订购商品，而每个 `Product` 都有一个 `stock` 列。订单的数量不应超过商品的库存。要在 `rules` 函数中查找该商品，请传入路由参数名调用 `request.model`：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

use crate::models::Product;

#[laravel::input]
pub struct StoreOrder {
    #[validate(required, min_value(1))]
    quantity: u32,
}

impl ValidatesRequest for StoreOrder {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        let product: Product = request.model("product").await?;

        Ok(rules.field("quantity", [Rule::max_value(product.stock)]))
    }
}
```

如果 URL 中的 ID 没有对应的商品，请求会收到 `404`。Laravel 每次请求只会查找一次该商品，因此你的处理函数也可以直接接收 `product: Product` 参数而不会产生额外查询。

由于 Laravel 会在调用 `rules` 之前将输入解码到你的结构体中，因此你也可以在决定添加哪些规则时检查 `self` 上的字段。例如，Webhook 表单可能要求 HTTP Webhook 使用 HTTPS URL，而队列 Webhook 使用标识符：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

#[laravel::input]
pub struct StoreWebhook {
    #[validate(required, one_of("http", "queue"))]
    kind: String,
    #[validate(required)]
    target: String,
}

impl ValidatesRequest for StoreWebhook {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, _request: &Request, rules: Rules) -> laravel::Result<Rules> {
        if self.kind == "http" {
            Ok(rules.field("target", [Rule::url(["https"])]))
        } else {
            Ok(rules.field("target", [Rule::alpha_dash()]))
        }
    }
}
```

<a name="validating-in-a-handler"></a>
## 在处理函数中验证

大多数处理函数都接收 `Valid<T>`。如果你想自行决定验证失败时的行为，请改用 `Request` 并调用 `request.validate::<T>()`。如果在结果上使用 `?`，Laravel 会将浏览器重定向回表单并附带错误和用户输入，或为 API 客户端返回列出错误的 `422` JSON 响应：

```rust
use laravel::prelude::*;

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let form: StorePost = request.validate().await?;

    // Store the post...

    Ok(Redirect::back())
}
```

要改用自定义响应，请对 `ValidationError` 进行模式匹配。例如，在不重新加载页面的情况下原地替换表单的页面上，下面这个处理函数仅返回表单的模板片段。该片段会显示错误并通过 `with_input` 保留用户输入的内容，且响应状态码为 `422`：

```rust
use laravel::prelude::*;
use laravel::validation::ValidationError;

pub async fn store(request: Request) -> laravel::Result<Response> {
    let form = match request.validate::<StorePost>().await {
        Ok(form) => form,
        Err(ValidationError::Invalid(errors)) => {
            return Ok(view("posts.create", data! {})
                .with_errors(errors)
                .with_input(&request)
                .fragment("form")
                .with_status(StatusCode::UNPROCESSABLE_ENTITY)
                .into_response());
        }
        Err(ValidationError::Failed(error)) => return Err(error),
    };

    // Store the post...

    Ok(redirect!(index).into_response())
}
```

`ValidationError::Invalid` 保存字段错误。`ValidationError::Failed` 保存导致验证中断的错误（例如 [`unique` 规则](#database-records)中发生的数据库故障）。使用 `?` 返回它，以便你的错误处理器能够报告它。

<a name="adding-errors-after-validation"></a>
### 在验证后添加错误

规则每次只检查一个字段，因此无法表达应用的所有业务逻辑。例如，酒店房间是否空闲同时取决于客人选择的两个日期以及数据库中已有的预订。

对于这类检查，请先用规则验证能验证的部分，然后在处理函数中完成其余检查。如果输入未通过你的检查，请使用 `invalid!` 为该字段返回错误。用户会收到与验证失败相同的响应：重定向回表单并附带错误和用户输入，或为 API 客户端返回 `422` JSON 响应：

```rust
use laravel::prelude::*;
use laravel::time::civil::Date;
use laravel::validation::invalid;

use crate::models::{Booking, Room};

#[laravel::input]
#[validate(authenticated)]
pub struct StoreBooking {
    #[validate(required, exists(Room::id))]
    room_id: i64,
    #[validate(required, label = "arrival date")]
    starts_on: Date,
    #[validate(required, after(starts_on), label = "departure date")]
    ends_on: Date,
}

pub async fn store(Valid(form): Valid<StoreBooking>) -> laravel::Result<Redirect> {
    let taken = Booking::query()
        .filter(Booking::room_id.eq(form.room_id))
        .filter(Booking::starts_on.lt(form.ends_on))
        .filter(Booking::ends_on.gt(form.starts_on))
        .exists()
        .await?;

    if taken {
        invalid!(starts_on => "The room is already booked for some of those dates.");
    }

    // Store the booking...

    Ok(redirect!(bookings::index))
}
```

要使用 `invalid!` 为嵌套字段添加错误，请使用“点号”表示法编写字段路径，既可以是带引号的字面量（如 `"items.0.quantity"`），也可以是字符串表达式（如 `format!("items.{index}.quantity")`）。要为字段提供多条消息，请传入列表：

```rust
invalid!(
    password => ["The password is too common.", "The password appeared in a data breach."],
    "items.0.quantity" => "Only 3 are left in stock.",
    format!("members.{index}.user_id") => "This user is already a member.",
);
```

如果你想边检查边收集错误，请构建一个 `InvalidInput`，并为发现的每个问题调用 `add` 传入字段名和消息。当你从处理函数返回这些错误时，Laravel 会将用户重定向回表单并附带你添加的所有错误，或为 API 客户端返回列出它们的 `422` JSON 响应。

例如，下面这个处理函数根据商品库存检查订单中的每一项：

```rust
use laravel::validation::InvalidInput;

use crate::models::Product;

pub async fn store(Valid(order): Valid<StoreOrder>) -> laravel::Result<Redirect> {
    let mut errors = InvalidInput::new();

    for (index, item) in order.items.iter().enumerate() {
        let product = Product::find_or_fail(item.product_id).await?;

        if i64::from(item.quantity) > product.stock {
            errors.add(
                format!("items.{index}.quantity"),
                format!("Only {} are left in stock.", product.stock),
            );
        }
    }

    if !errors.is_empty() {
        return Err(errors.into());
    }

    // Store the order...

    Ok(redirect!(orders::index))
}
```

要将用户发送到表单以外的其他位置（例如购物车页面），请自行携带错误重定向：

```rust
return Ok(redirect!(cart::show).with_errors(errors));
```

在[包含多个表单的页面](#pages-with-several-forms)上，你添加的错误会自动限定在与验证错误相同的表单作用域内。存在提交的 `_form` 名称时 Laravel 会使用它，否则回退到类型的 `#[validate(form = "...")]` 名称。无论你是直接返回错误还是将其附加到重定向或视图上，这一行为都适用。若要改用其他表单，请调用 `errors.for_form("register")`。

<a name="validating-outside-a-request"></a>
## 在请求之外验证

有时你需要检查并非来自请求的数据，例如控制台命令导入的 CSV 文件的每一行。在结构体上派生 `Validate` 以声明该行的规则，构建该结构体，然后调用 `validate`：

```rust
use laravel::validation::{Validate, ValidationError};

#[derive(Validate)]
struct ImportedPost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(required)]
    body: String,
}

pub async fn import_row(row: &[String]) -> laravel::Result<()> {
    let post = ImportedPost {
        title: row[0].clone(),
        body: row[1].clone(),
    };

    match post.validate().await {
        Ok(()) => {
            // Store the post...
        }
        Err(ValidationError::Invalid(errors)) => {
            for (field, messages) in errors.errors() {
                for message in messages {
                    println!("{field}: {message}");
                }
            }
        }
        Err(ValidationError::Failed(error)) => return Err(error),
    }

    Ok(())
}
```

`validate` 会像其他任何 `Validate` 结构体一样检查结构体字段。在返回 `laravel::Result` 的处理函数内部，你可以直接用 `?` 传播 `post.validate().await?`，Laravel 会将 `ValidationError::Invalid` 转换为 API 请求的 `422` JSON 响应或浏览器请求的带错误重定向。使用 `#[fills(Post)]` 同时派生 `Fill` 和 `Validate`，即可将已验证的结构体直接传给 `create!` 或 `update!`：

```rust
use laravel::model::{Fill, create};
use laravel::prelude::*;
use laravel::validation::Validate;

use crate::models::{Post, User};

#[derive(Validate, Fill)]
#[fills(Post)]
struct ImportedPost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(required)]
    body: String,
}

pub async fn import(Authenticated(user): Authenticated<User>) -> laravel::Result<Redirect> {
    let input = ImportedPost {
        title: "Imported post".into(),
        body: "Post contents...".into(),
    };

    input.validate().await?;

    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

要了解更多关于 `Fill` 结构体的内容，请参阅模型指南的[填充结构体](models.md#fill-structs)章节。

<a name="lenient-input"></a>
## 忽略无效值的过滤器

列表页面通常从查询字符串中读取筛选条件，例如 `/issues?priority=high&assignee=7`。用户会收藏和分享这些 URL，因此筛选参数抵达时可能已包含不再有效的值。对于打开书签的用户来说，重定向回去并无帮助，因为没有上一页表单可以显示错误。更好的做法是丢弃无效的筛选条件并显示列表。

使用 `#[laravel::query]` 标记筛选器结构体并使用 `Query<T>` 提取它。每个带有回退值（`Option<T>`、`#[default]` 或 `#[default = value]`）的字段都是宽松的：如果参数为空白、无法解码（例如未知枚举值或 `i64` 收到 `assignee=abc`），或者未通过其 `#[validate(..)]` 规则，Laravel 会丢弃该字段并使用其回退值，同时保留其余字段：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[derive(Deserialize, Serialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Low,
    High,
}

#[laravel::query]
#[derive(Serialize)]
pub struct IssueFilters {
    priority: Option<Priority>,
    assignee: Option<i64>,
    #[default]
    #[validate(max_length(100))]
    q: String,
    #[default = 1]
    #[validate(min_value(1))]
    page: u32,
    #[default]
    labels: Vec<i64>,
}

pub async fn index(Query(filters): Query<IssueFilters>) -> Page {
    // Query the issues that match the filters...

    inertia::render("Issues/Index", props! { filters })
}
```

`/issues?priority=bogus&assignee=7&page=0` 到达处理函数时，`priority` 为 `None`，`assignee` 为 `Some(7)`，`page` 为 `1`。没有 `Option` 或 `#[default]` 的字段仍为必填项，在缺失或无效时会返回 `400 Bad Request`。要了解更多，请参阅[查询字符串输入](requests.md#query-string-input)。

处理函数将筛选条件传回页面，以便页面显示当前应用了哪些条件。由于 Inertia 以 JSON 形式向浏览器发送 props，因此 `IssueFilters` 和 `Priority` 也派生了 `Serialize`。

<a name="rules"></a>
## 可用规则

以下各节列出了 Laravel 内置的所有规则，按每条规则检查的值类型分组。每节的表格展示了在字段 `#[validate(...)]` 属性中的写法，这也是最常见的用法：

```rust
#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(100))]
    title: String,
    #[validate(required, one_of("draft", "published"))]
    status: String,
}
```

当你改在代码中添加规则时（例如在 [`rules` 函数](#adding-rules-from-the-request)中），每条规则在 `Rule` 上都有一个同名构造函数。接收多个值的规则（如 `one_of`）以数组形式接收它们：

```rust
rules
    .field("title", [Rule::required(), Rule::max_length(100)])
    .field("status", [Rule::required(), Rule::one_of(["draft", "published"])])
```

大多数规则会跳过缺失字段和空白字符串。对于必须有值的字段，请添加 `required`。

<a name="text-and-choices"></a>
### 文本与选项

| 属性 | 通过条件 |
| --- | --- |
| `string` | 文本。`String` 字段默认已具备此规则 |
| `min_length(3)` | 至少包含 3 个字符的文本 |
| `max_length(255)` | 最多包含 255 个字符的文本 |
| `one_of("draft", "published")` | 属于给定选项之一 |
| `not_one_of("admin", "root")` | 不属于任何给定选项 |
| `confirmed` | 与 `<name>_confirmation` 字段相同，例如 `password_confirmation` |
| `same(email)` | 与另一个字段相同 |
| `different(username)` | 与另一个字段不同 |
| `alpha` | 仅包含任意语言的字母，例如 `José` |
| `alpha_num` | 任意语言的字母和数字 |
| `alpha_dash` | 任意语言的字母、数字、连字符和下划线 |
| `ascii` | 仅限 ASCII 字符。可与 `alpha_dash` 结合用于用户名（如 `jane_doe`） |
| `lowercase` | 已全部为小写 |
| `uppercase` | 已全部为大写 |
| `starts_with("+1", "+44")` | 以给定前缀之一开头 |
| `ends_with(".jpg", ".png")` | 以给定后缀之一结尾 |
| `doesnt_start_with("_")` | 不以任何给定前缀开头 |
| `doesnt_end_with(".exe")` | 不以任何给定后缀结尾 |
| `digits(4)` | 恰好 4 位数字 |
| `digits_between(4, 6)` | 4 到 6 位数字之间 |
| `min_digits(4)` | 至少 4 位数字 |
| `max_digits(6)` | 至多 6 位数字 |

长度按字符数而非字节数计算，且边界均为闭区间（包含边界值）。

<a name="numeric-bounds"></a>
### 数字

| 属性 | 通过条件 |
| --- | --- |
| `min_value(1)` | 至少为 1 |
| `max_value(100)` | 至多为 100 |
| `between(0.0, 5.0)` | 在 0 到 5 之间（含边界） |
| `gt(minimum)` | 大于另一个字段 |
| `gte(minimum)` | 大于或等于另一个字段 |
| `lt(price)` | 小于另一个字段 |
| `lte(price)` | 小于或等于另一个字段 |
| `decimal(2)` | 恰好有 2 位小数的数字 |
| `decimal(2, 4)` | 有 2 到 4 位小数的数字 |
| `multiple_of(12)` | 12 的倍数 |

这些规则比较的是数值而非文本长度，并且接受以文本形式发送的数字（例如表单的 `"12.50"`）。例如，下面这个表单接收 1 到 100 件商品的订单，以及 0 到 5 分的可选评分：

```rust
#[laravel::input]
pub struct StoreOrder {
    #[validate(required, min_value(1), max_value(100))]
    quantity: u32,
    #[validate(between(0.0, 5.0))]
    rating: Option<f64>,
}
```

<a name="comparing-numeric-fields"></a>
`gt`、`gte`、`lt` 和 `lte` 始终指定另一个字段名，绝不能是字面量数字。对于固定边界，请使用 `min_value`、`max_value` 或 `between`。当另一个字段缺失时比较会失败，因此如果客户端必须发送该字段，请为其加上 `required`：

```rust
#[laravel::input]
pub struct PriceRange {
    #[validate(required, min_value(0), label = "minimum price")]
    minimum: u64,
    #[validate(required, gte(minimum), label = "maximum price")]
    maximum: u64,
}
```

<a name="decimal-places-and-multiples"></a>
#### 小数位数与倍数

`decimal` 会统计用户输入的小数位数。使用 `decimal(2)` 时，`"12.50"` 会通过，而 `"12"`、`"12.5"` 和 `"12.500"` 会失败。如果价格不能为负数，请加上 `min_value(0)`：

```rust
use laravel::numeric::Decimal;

#[laravel::input]
pub struct StoreProduct {
    #[validate(required, decimal(2), min_value(0))]
    price: Decimal,
    #[validate(required, multiple_of(12))]
    quantity: u32,
}
```

对于金额和其他精确数值，请使用 `laravel::numeric::Decimal` 而非 `f64`。`Valid<T>` 会将表单文本和 JSON 数字解码为 `Decimal` 而不进行四舍五入，且[数据库](database.md#decimals)会精确存储它。`f64` 字段接收的则是近似值。

<a name="calendar-dates"></a>
### 日期与时间

| 属性 | 通过条件 |
| --- | --- |
| `date` | 真实的日历日期，例如 `2024-02-29` |
| `datetime` | 带 UTC 偏移量的时间戳，例如 `2024-02-29T09:30:00Z` |
| `date_format("%d/%m/%Y")` | 符合指定格式之一的文本 |
| `timezone` | 时区名称，例如 `America/Chicago` |
| `after(starts_on)` | 晚于另一个字段的日期或时间 |
| `after_or_equal(starts_on)` | 等于或晚于另一个字段的日期或时间 |
| `before(ends_on)` | 早于另一个字段的日期或时间 |
| `before_or_equal(ends_on)` | 等于或早于另一个字段的日期或时间 |
| `date_equals(starts_on)` | 与另一个字段的日期或时间相同 |
| `after_today` | 晚于今天的日期 |
| `today_or_after` | 今天或更晚的日期 |
| `before_today` | 早于今天的日期 |
| `today_or_before` | 今天或更早的日期 |

HTML `<input type="date">` 会提交类似 `2024-02-29` 的日期。将字段声明为 [`laravel::time::civil::Date`](time.md)，Laravel 就会像 `date` 规则一样检查该值是否为真实的日历日期。你的处理函数随后会收到类型化的日期：

```rust
use laravel::time::civil::Date;

#[laravel::input]
pub struct StoreBooking {
    #[validate(required, today_or_after, label = "arrival date")]
    starts_on: Date,
    #[validate(required, after_or_equal(starts_on), label = "departure date")]
    ends_on: Date,
}
```

在这个示例中，客人可以预订从今天或之后开始，并在入住当天或之后结束的住宿。Laravel 使用其时钟所用的 UTC 时区来与今天的日期进行比较，因此对于世界其他地区的某些用户来说，UTC 的今天可能已经是明天了。

`timezone` 接受来自 IANA 时区数据库的名称，例如 `America/Chicago` 或 `UTC`。将该字段声明为 `String`，并在需要以用户时区显示时间时将其传给 `in_tz`。例如，`laravel::now().in_tz(&form.timezone)?` 会返回该时区的当前时间（`ZonedDateTime`）。要了解更多，请参阅日期与时间指南的[时区](time.md#timezones)章节。

<a name="date-times"></a>
#### 日期时间

`datetime` 要求符合 RFC 3339 标准、包含秒数和 UTC 偏移量的时间戳，例如 `2024-02-29T09:30:00Z` 或 `2024-02-29T09:30:00-05:00`。[`laravel::time::Timestamp`](time.md) 字段会自行检查此格式（与 `datetime` 规则一致），你的处理函数会收到该值所描述的时间点。当诸如 `after` 之类的规则比较两个时间戳时，它比较的是它们所代表的时间瞬间，而非字面上的时钟时间。例如，`2024-02-29T09:30:00-05:00` 晚于 `2024-02-29T10:00:00Z`，因为纽约时间 9:30 是 UTC 时间 14:30：

```rust
use laravel::time::Timestamp;

#[laravel::input]
pub struct StoreAppointment {
    #[validate(required, label = "start time")]
    starts_at: Timestamp,
    #[validate(required, after(starts_at), label = "end time")]
    ends_at: Timestamp,
}
```

> [!NOTE]
> HTML `<input type="datetime-local">` 提交的时间没有偏移量，因此无法通过 `datetime`。请使用 `date_format("%Y-%m-%dT%H:%M")` 进行验证，并在处理函数中选择时区。

<a name="date-formats"></a>
#### 日期格式

`date` 和 `datetime` 规则仅接受浏览器日期输入框和大多数 API 发送的标准格式，例如 `2024-02-29`。有时日期会以其他格式到达，例如用户在普通文本输入框中输入 `29/02/2024` 作为生日。对于这些字段，请改用 `date_format`，并传入预期的 [strftime 格式](https://docs.rs/jiff/latest/jiff/fmt/strtime/index.html)（如 `%d/%m/%Y`）。文本必须是完全符合该格式的真实日期，因此 `%d/%m/%Y` 会拒绝 `29/02/2023` 和 `1/02/2024`。

由于文本不是标准格式，请将字段声明为 `String`，并在验证后将其解析为日期：

```rust
use laravel::time::civil::Date;
use laravel::validation::Valid;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, date_format("%d/%m/%Y"))]
    birthday: String,
}

pub async fn update(Valid(form): Valid<UpdateProfile>) -> laravel::Result<Redirect> {
    let birthday = Date::strptime("%d/%m/%Y", &form.birthday)?;

    // Store the birthday...

    Ok(Redirect::back())
}
```

诸如 `after` 和 `today_or_after` 之类的日期比较规则仅识别标准格式。因此，若要比较以其他格式传入的日期，请在处理函数中解析后再进行比较。

<a name="formats"></a>
### 格式

| 属性 | 通过条件 |
| --- | --- |
| `email` | 邮箱地址 |
| `url` | `http` 或 `https` URL |
| `url("https", "wss")` | 使用指定协议方案之一的 URL |
| `uuid` | 带连字符形式的 UUID |
| `uuid(7)` | 版本 7 的 UUID |
| `ulid` | ULID |
| `ip` | IPv4 或 IPv6 地址 |
| `ipv4` | IPv4 地址 |
| `ipv6` | IPv6 地址 |
| `mac_address` | MAC 地址 |
| `hex_color` | 诸如 `#1e90ff` 的十六进制颜色 |
| `json` | JSON 文本 |
| `base64` | 带填充的 Base64 文本 |
| `regex(r"\A[A-Z]{3}\z")` | 匹配该正则表达式的文本 |
| `not_regex(r"(?i)admin")` | 不匹配该正则表达式的文本 |

例如，下面这个表单检查联系人的邮箱地址、可选网站以及必须使用 HTTPS 的回调 URL：

```rust
#[laravel::input]
pub struct UpdateContact {
    #[validate(required, email)]
    email: String,
    #[validate(url)]
    website: Option<String>,
    #[validate(url("https").message("Please enter an HTTPS callback URL."))]
    callback: Option<String>,
}
```

大多数情况下，你不需要使用 `ip`、`uuid` 或 `ulid` 规则。请直接将字段声明为其对应的类型，例如 IP 地址使用 `std::net::IpAddr`、`Ipv4Addr` 或 `Ipv6Addr`，ID 使用 `laravel::str::Uuid` 或 `laravel::str::Ulid`。Laravel 会像对应规则一样检查值的格式，并在格式错误时显示规则的错误消息。你的处理函数随后会收到解析后的值：

```rust
use std::net::IpAddr;

use laravel::str::Uuid;

#[laravel::input]
pub struct StoreDevice {
    device_id: Uuid,
    address: IpAddr,
}
```

仅在 `String` 字段上，或需要指定 UUID 版本（如 `uuid(7)`）时才使用这些规则。

<a name="regular-expressions"></a>
#### 正则表达式

模式使用 [Rust 正则语法](https://docs.rs/regex/latest/regex/#syntax)，不带 `/` 分隔符。模式默认在文本任意位置匹配，因此请使用 `\A` 和 `\z` 锚定以匹配整个值：

```rust
#[laravel::input]
pub struct StoreProduct {
    #[validate(required, regex(r"\A[A-Z]{3}-[0-9]{4}\z"))]
    sku: String,
}
```

Rust 的正则语法不支持环视（look-around）或反向引用（backreferences）。

<a name="presence-and-acceptance"></a>
### 存在性与接受度

| 属性 | 通过条件 |
| --- | --- |
| `required` | 存在且非空。`0` 和 `false` 可通过 |
| `filled` | 如果存在，则不能为空 |
| `present` | 存在，即使为空 |
| `missing` | 不存在。即使是 `null` 也会失败 |
| `prohibited` | 不存在或为空 |
| `accepted` | `"yes"`、`"on"`、`"1"`、`1`、`true` 或 `"true"` |
| `declined` | `"no"`、`"off"`、`"0"`、`0`、`false` 或 `"false"` |

空值是指 `null`、空白文本或空列表。与其他规则不同，这些规则会检查缺失或为空的字段。当其中一条失败时，Laravel 会跳过该字段后续的规则。唯一的例外是 `prohibited`：如果用户本不该发送的字段同时格式错误，用户会看到这两条错误。要了解更多仅在另一个字段具有特定值时才生效的规则（如 `required_if`），请参阅[条件规则](#conditional-rules)。

对于用户必须勾选的复选框（例如接受服务条款），请使用 `accepted`。浏览器根本不会提交未勾选的复选框，因此请为可选复选框的 `bool` 字段加上 `#[serde(default)]`。如果不加，未勾选的复选框会以“The newsletter field is required.”失败：

```rust
use laravel::hash::Password;

#[laravel::input]
pub struct Register {
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
    #[validate(accepted)]
    terms: bool,
    #[serde(default)]
    newsletter: bool,
}
```

<a name="database-records"></a>
### 数据库记录

`unique` 检查表中是否尚无任何行包含提交的值（例如邮箱地址尚未被占用）。`exists` 检查表中是否存在某一行包含提交的值（例如用户选择的分类 ID）。向每条规则传入要检查的[模型](models.md)列：

```rust
use crate::models::{Category, Post, Tag};

#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255), unique(Post::slug))]
    slug: String,
    #[validate(required, exists(Category::id))]
    category_id: i64,
    #[validate(bail, max_items(20), each(exists(Tag::id)))]
    tag_ids: Vec<i64>,
}
```

这些规则会在模型的[数据库连接](database.md)上查询模型的表。字段类型必须与列类型匹配，因此带有 `exists(Category::id)` 的 `String` 字段无法通过编译。

对于没有模型的表，请依次传入表名和列名，如 `exists("categories", "id")`。如果不传列名，规则将使用字段的 Rust 名称，因此 `slug` 上的 `unique("posts")` 会检查 `posts.slug`。使用表名时始终查询默认连接。

每条规则检查一个值。要检查列表中的每个 ID，请使用 `each(exists(..))`。这会为每一项执行一次查询，因此请使用 `max_items` 限制列表长度并加上 `bail`，以便在执行任何查询前拦截过长的列表。

比较遵循列的排序规则（collation）。当数据库中有 `taylor@example.com` 时，使用不区分大小写排序规则的 MySQL 列会匹配 `Taylor@example.com`，而 PostgreSQL 和 SQLite 会精确比较文本。对于邮箱地址等字段，请像[转换输入字段](#transforming-input-fields)中所述那样添加 `#[transform(lowercase)]`，在验证和存储之前规范化值。

<a name="ignoring-a-row"></a>
#### 忽略某一行

当用户更新个人资料时，他们当前的邮箱地址已经存在于 `users` 表中，因此普通的 `unique` 规则会报告该邮箱已被占用。添加 `ignore = user` 以跳过当前登录用户的行：

```rust
#[laravel::input]
pub struct UpdateProfile {
    #[validate(required, email, unique(User::email, ignore = user))]
    email: String,
}
```

编辑其他记录的页面也有同样的问题。在 `PUT /teams/{team}` 上，团队自身的行已经保存了它当前的名称。添加 `ignore = route("team")` 以跳过 URL 中指定的团队：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::Team;

#[laravel::input(fills = Team)]
#[validate(authenticated)]
pub struct UpdateTeam {
    #[validate(required, unique(Team::name, ignore = route("team")))]
    name: String,
}

// PUT /teams/{team}
pub async fn update(
    mut team: Team,
    Valid(input): Valid<UpdateTeam>,
) -> laravel::Result<Redirect> {
    update!(team { ..input }).await?;

    Ok(Redirect::back())
}
```

该规则会像处理函数参数 `team: Team` 一样查找团队，因此对于使用 slug 的团队路由也同样有效。

`ignore = user` 会从 Session 会话中读取用户，因此需要带有 Session 会话的路由或[请求看守器](authentication.md)。当 ID 来自其他地方时，请在 [`rules` 函数](#adding-rules-from-the-request)中使用 `Rule::unique(..).ignore(id)` 添加规则，或者在处理函数中检查记录并使用 [`invalid!`](#adding-errors-after-validation) 返回错误。

<a name="filtering-rows"></a>
#### 过滤行

有时只有部分行应当计入检查，例如尚未归档的分类。`filter` 将 `unique` 或 `exists` 规则限制为满足[查询构造器条件](queries.md#conditions)的行。例如，下面这条规则只接受未归档的分类：

```rust
use crate::models::Category;

#[laravel::input]
pub struct StorePost {
    #[validate(required, exists(Category::id, filter = Category::archived_at.is_null()))]
    category_id: i64,
}
```

使用 `&`、`|` 和 `!` 组合条件，如 `filter = Category::active.eq(true) & !Category::hidden.eq(true)`。使用表名时，请通过 `laravel::db::col` 编写条件，如 `exists("categories", "id", filter = col("archived_at").is_null())`。

在使用[路由模型绑定](models.md#route-model-binding)的路由上（例如 `POST /projects/{project}/issues`），过滤条件通常需要用到已绑定的模型。在这里，议题的标签必须属于 URL 中的项目。要将列与该项目的主键比较，请在条件中编写 `route::<Project>("project")`。规则会查找 `{project}` 对应的项目，并将列与其主键进行比较：

```rust
use laravel::prelude::*;

use crate::models::{Label, Project};

#[laravel::input]
#[validate(authenticated)]
pub struct StoreIssue {
    #[validate(required, max_length(255))]
    title: String,
    #[serde(default)]
    #[validate(
        max_items(10),
        each(exists(Label::id, filter = Label::project_id.eq(route::<Project>("project")))),
    )]
    label_ids: Vec<i64>,
}

// POST /projects/{project}/issues
pub async fn store(
    project: Project,
    Valid(input): Valid<StoreIssue>,
) -> laravel::Result<Redirect> {
    // Create the issue...

    Ok(Redirect::back())
}
```

来自其他项目的标签会以“The selected label_ids.0 is invalid.”失败。

当条件需要一个非模型的路由参数时，请在你的 [`rules` 函数](#adding-rules-from-the-request)中添加该规则。例如，如果邀请的邮箱地址必须在路由指定的团队内唯一，请读取该路由参数并用它过滤 `Rule::unique`：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

use crate::models::Member;

#[laravel::input]
pub struct StoreInvitation {
    #[validate(required, email)]
    email: String,
}

impl ValidatesRequest for StoreInvitation {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        let team: i64 = request
            .route("team")
            .and_then(|id| id.parse().ok())
            .or_abort(404)?;

        Ok(rules.field(
            "email",
            [Rule::unique(Member::email).filter(Member::team_id.eq(team))],
        ))
    }
}
```

`Rule::unique` 和 `Rule::exists` 返回构建器，因此你可以链式调用 `ignore` 和 `filter` 等选项。由于构建器的类型与其他规则不同，请在元组而非数组中将其与其他规则组合：

```rust
rules.field(
    "email",
    (
        Rule::max_length(255),
        Rule::unique(Member::email).filter(Member::team_id.eq(team)),
    ),
)
```

<a name="passwords"></a>
### 密码

当用户选择新密码时（例如在注册和密码重置表单上），你通常希望每个表单都强制执行相同的复杂度要求。`password` 规则会根据应用的默认密码规则验证字段：

```rust
use laravel::hash::Password;

#[laravel::input]
pub struct ResetPassword {
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}
```

默认情况下，`password` 规则要求至少 8 个字符。要在一处统一自定义应用的密码要求，请在 `src/app.rs` 的 `with_services` 中注册一个 `PasswordRule`：

```rust
use laravel::validation::PasswordRule;

Application::configure()
    .with_services(|app| {
        app.instance(PasswordRule::min(8).letters().mixed_case().numbers());
    })
```

| 方法 | 要求 |
| --- | --- |
| `PasswordRule::min(8)` | 至少 8 个字符 |
| `max(64)` | 至多 64 个字符 |
| `letters()` | 至少包含一个字母 |
| `mixed_case()` | 至少包含一个大写字母和一个小写字母 |
| `numbers()` | 至少包含一个数字 |
| `symbols()` | 至少包含一个符号，例如标点或空格 |

如果某个特定表单需要不同于应用默认值的要求（例如管理员密码需要 12 个字符和一个符号），请直接将这些选项传给 `password` 规则：

```rust
#[validate(required, password(min = 12, symbols), confirmed)]
password: Password,
```

<a name="current-password"></a>
### 当前密码

`current_password` 检查字段是否与当前登录用户的密码匹配。在修改用户密码或邮箱地址的表单上使用它：

```rust
use laravel::hash::Password;

#[laravel::input]
pub struct UpdatePassword {
    #[validate(required, current_password)]
    current_password: Password,
    #[validate(required, password, confirmed)]
    password: Password,
}
```

对于错误的密码和访客，该规则会以“The password is incorrect.”失败。与 `ignore = user` 一样，它会从 Session 会话或[请求看守器](authentication.md)中读取用户。

请像此表单一样将密码字段声明为 `laravel::hash::Password` 而非 `String`。`Password` 会让明文密码远离你的日志，且 Laravel 绝不会将其作为旧输入闪存到 Session 会话中。要了解更多，请参阅哈希指南的[密码字段](hashing.md#password-fields)章节。

<a name="files"></a>
### 文件

要验证[上传的文件](requests.md#files)，请将其声明为 `UploadedFile` 字段并在字段上添加文件规则。你的处理函数随后会在已验证的结构体中收到该文件，从而可以存储它：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, max_length(255))]
    name: String,
    #[validate(required, image, max_kilobytes(2048))]
    avatar: UploadedFile,
    #[validate(mimes("pdf"), max_kilobytes(10240))]
    resume: Option<UploadedFile>,
}

pub async fn update(Valid(form): Valid<UpdateProfile>) -> laravel::Result<Redirect> {
    let path = form.avatar.store("avatars").disk("public").await?;

    // Save the avatar's path...

    Ok(Redirect::back())
}
```

对于可选文件，请使用 `Option<UploadedFile>`。对于名为 `photos[]` 的 `<input type="file" multiple>`，请使用 `Vec<UploadedFile>`，规则会检查每一个文件。`min_items` 和 `max_items` 用于限制列表包含的文件数量。

| 属性 | 通过条件 |
| --- | --- |
| `file` | 上传的文件 |
| `image` | JPEG、PNG、GIF、BMP 或 WebP 图片 |
| `mimes("pdf", "video/*")` | 属于这些类型之一的文件，可按扩展名（如 `pdf`）或 MIME 类型（如任意视频 `video/*`）指定 |
| `extensions("csv")` | 文件名具有这些扩展名之一的文件 |
| `min_kilobytes(10)` | 至少 10 KB 的文件 |
| `max_kilobytes(2048)` | 至多 2,048 KB 的文件 |

`image` 和 `mimes` 会检查文件内容而非用户提供的文件名，因此重命名的文本文件无法通过 `image`。SVG 也会在 `image` 检查中失败，因为 SVG 可能携带脚本。

诸如 CSV 之类的文本格式在内容中没有可识别的魔数特征，因此 `mimes("csv")` 会拒绝所有 CSV 文件。请改用 `extensions` 检查这些文件。它只查看文件名的末尾（如 `.csv`），因此无法判断名为 `contacts.csv` 的文件是否真的是 CSV。

[`LimitUploads`](middleware.md#body-size) 中间件会在验证读取之前拒绝过大的表单，因此请将其限制设置为高于你最大的 `max_kilobytes`。

<a name="conditional-rules"></a>
## 条件规则

有些字段仅在另一个字段具有特定值时才有效。例如，当客户选择配送时需要填写收货地址，而此时自提说明则毫无意义。请将此类字段声明为 `Option`，以便在条件不适用时可以缺省：

```rust
#[laravel::input]
pub struct StoreShipment {
    #[validate(required, one_of("ship", "pickup"))]
    delivery: String,
    #[validate(required_if(delivery, "ship"))]
    address: Option<String>,
    #[validate(prohibited_if(delivery, "ship"))]
    pickup_notes: Option<String>,
}
```

| 属性 | 要求字段必填或必须为空 |
| --- | --- |
| `required_if(delivery, "ship")` | 当 `delivery` 为 `ship` 时必填 |
| `required_unless(delivery, "pickup")` | 除非 `delivery` 为 `pickup`，否则必填 |
| `required_with(phone, email)` | 当任意指定字段非空时必填 |
| `required_with_all(phone, email)` | 当所有指定字段都非空时必填 |
| `required_without(phone, email)` | 当任意指定字段为空时必填 |
| `required_without_all(phone, email)` | 当所有指定字段都为空时必填 |
| `required_if_accepted(terms)` | 当该字段被[接受](#presence-and-acceptance)时必填 |
| `required_if_declined(terms)` | 当该字段被拒绝时必填 |
| `prohibited_if(delivery, "pickup")` | 当 `delivery` 为 `pickup` 时必须为空 |
| `prohibited_unless(delivery, "ship")` | 除非 `delivery` 为 `ship`，否则必须为空 |
| `prohibited_if_accepted(terms)` | 当该字段被接受时必须为空 |
| `prohibited_if_declined(terms)` | 当该字段被拒绝时必须为空 |
| `prohibits(phone, email)` | 当本字段非空时，其他指定字段必须为空 |
| `accepted_if(delivery, "ship")` | 当 `delivery` 为 `ship` 时必须被接受 |
| `declined_if(delivery, "ship")` | 当 `delivery` 为 `ship` 时必须被拒绝 |

要检查字段是否已提交（无论其值是什么），请使用 `present_if`、`present_unless`、`present_with`、`present_with_all`、`missing_if`、`missing_unless`、`missing_with` 或 `missing_with_all`。

条件规则指定的字段属于与该规则相同的结构体。因此，当表单发送地址列表时，每个地址都会检查其自身的国家。在下面这个示例中，美国的地址必须包含州，而加拿大的地址则不需要：

```rust
#[laravel::input]
pub struct StoreShipments {
    #[validate(required)]
    addresses: Vec<Address>,
}

#[laravel::input]
pub struct Address {
    #[validate(required)]
    country: String,
    #[validate(required_if(country, "US"))]
    state: Option<String>,
}
```

要检查嵌套结构体中的字段，请通过结构体的字段路径引用它。例如，下面这个订单在收货地址位于美国时要求填写电话号码：

```rust
#[laravel::input]
pub struct StoreOrder {
    shipping: Address,
    #[validate(required_if(shipping.country, "US"))]
    phone: Option<String>,
}
```

即使请求以其他名称发送字段，条件规则仍使用其 Rust 字段名来引用另一个字段。例如，JavaScript 客户端可能发送 `shippingCountry` 和 `phoneNumber`，`#[serde(rename_all = "camelCase")]` 会将它们映射到结构体的 `shipping_country` 和 `phone_number` 字段。规则中仍然写作 `shipping_country`，并且字段路径的每一段都会在编译期检查，因此拼写错误的字段无法通过编译：

```rust
#[laravel::input]
#[serde(rename_all = "camelCase")]
pub struct StoreOrder {
    shipping_country: String,
    #[validate(required_if(shipping_country, "US"))]
    phone_number: Option<String>,
}
```

你在代码中添加的规则（例如在 [`rules` 函数](#adding-rules-from-the-request)中）直接作用于请求输入，因此它们按请求发送的字段名（如 `"phoneNumber"`）来指定字段。

规则比较的值必须精确匹配，因此当请求发送 `"us"` 时，`required_if(country, "US")` 不会触发。

布尔值和数字则更为宽松。HTML 表单会将所有值作为文本发送，因此已勾选的复选框到达时是 `"on"` 而不是 `true`。Laravel 考虑到了这一点，因此无论 JSON 客户端发送 `true` 还是表单发送 `"on"`，`required_if(enabled, true)` 都会生效。同样，`required_if(count, 2)` 会同时匹配 `2` 和 `"2"`。

<a name="nested-objects"></a>
## 嵌套对象

有时请求会将相关字段嵌套在一个对象内部，例如结账时的收货地址和账单地址。JSON 客户端将每个地址作为对象发送，如 `{"shipping": {"city": "Chicago"}}`，而 HTML 表单则使用方括号命名地址字段，如 `<input name="shipping[city]">`。Laravel 会将两者读取为相同的结构。

要验证嵌套对象，请将其声明为带有 `#[laravel::input]` 标记的独立结构体，例如 `Address` 结构体。随后，该类型的字段（如 `shipping: Address`）就会使用 `Address` 结构体的规则来检查该嵌套对象：

```rust
#[laravel::input]
pub struct StoreOrder {
    shipping: Address,
    billing: Option<Address>,
}

#[laravel::input]
pub struct Address {
    #[validate(required, max_length(255))]
    street: String,
    #[validate(required)]
    city: String,
    country: String,
    #[validate(required_if(country, "US"))]
    postal_code: Option<String>,
}
```

如果收货地址缺少城市，Laravel 会在 `shipping.city` 下报告错误，以便你的表单在正确的输入框旁显示它。`billing` 字段是 `Option`，因此客户可以省略账单地址（例如账单地址与收货地址相同）。当请求确实包含账单地址时，Laravel 会使用相同的 `Address` 规则对其进行检查。

只有 `StoreOrder` 需要声明谁可以提交表单（例如使用 `#[validate(anyone)]`）。`Address` 结构体不需要，因为 Laravel 仅将其作为订单的一部分进行检查。

当你将嵌套对象作为映射（map）而非结构体接收时，可以使用 `allowed_keys` 和 `required_keys` 限制其键。例如，你可以只允许联系人的 `name` 和 `email` 并拒绝任何其他键，同时要求 `email` 键始终存在（即使其值为 `null`）：

```rust
use std::collections::HashMap;

#[laravel::input]
#[validate(anyone)]
pub struct UpdateContact {
    #[validate(allowed_keys("name", "email"), required_keys("email"))]
    contact: HashMap<String, Option<String>>,
}
```

映射的值支持与列表相同的逐项验证。值为 `#[laravel::input]` 结构体的 `HashMap` 或 `BTreeMap` 会使用该结构体的规则验证每个条目，而 `each(...)` 会将规则应用于字符串、数字或文件映射中的每个值。例如，为每种语言提交翻译标题的表单（`titles[en]`、`titles[fr]`）可以限制每个标题的长度：

```rust
use std::collections::HashMap;

#[laravel::input]
#[validate(anyone)]
pub struct StorePost {
    #[validate(required, each(required, max_length(255)))]
    titles: HashMap<String, String>,
}
```

Laravel 会在对应的键下报告值的错误，例如 `titles.fr`。

<a name="validating-lists"></a>
## 验证列表

许多表单会发送列表，例如订单中的商品项或文章的标签。元素为 `#[laravel::input]` 结构体的 `Vec` 字段会使用该结构体的规则验证每一项。对于文本或数字列表，请将针对每一项的规则放在 `each(...)` 中：

```rust
use crate::models::Product;

#[laravel::input]
pub struct StoreOrder {
    #[validate(required, max_items(50))]
    items: Vec<OrderItem>,
    #[validate(max_items(10), distinct, each(required, max_length(50)))]
    tags: Vec<String>,
}

#[laravel::input]
pub struct OrderItem {
    #[validate(required, exists(Product::id))]
    product_id: i64,
    #[validate(required, min_value(1))]
    quantity: u32,
}
```

`each(...)` 之外的规则作用于列表本身，因此 `required` 会拒绝空列表。Laravel 使用“点号”表示法并附带条目在列表中的位置来报告条目错误，例如第三个商品项的数量为 `items.2.quantity`，第四个标签为 `tags.3`。表单使用方括号提交列表，如 `tags[]=rust` 或 `items[0][quantity]=2`，而 JSON 客户端则发送数组。

| 属性 | 通过条件 |
| --- | --- |
| `min_items(1)` | 至少有 1 项 |
| `max_items(10)` | 至多有 10 项 |
| `distinct` | 没有重复项 |
| `contains("editor")` | 包含列出的每一个值 |
| `doesnt_contain("admin")` | 不包含列出的任何值 |
| `list` | 键按顺序为 `0`、`1`、`2` 等 |

`Option<Vec<T>>` 接受缺失的列表，而 `Vec<Option<T>>` 接受为 `null` 的项。

<a name="contains-and-distinct"></a>
### 包含与唯一性

`contains`、`doesnt_contain` 和 `distinct` 会区分大小写地比较文本，并严格比较未类型化的 JSON 值。在诸如 `Vec<u64>` 或 `Vec<bool>` 之类的数字或布尔集合上，它们会比较解码后的数字或布尔值，因此 `"1"` 和 `1` 是匹配的：

```rust
#[laravel::input]
pub struct UpdateRoles {
    #[validate(required, contains("member"), doesnt_contain("owner"), distinct)]
    roles: Vec<String>,
}
```

<a name="custom-messages-and-labels"></a>
## 自定义消息与标签

每条内置规则都有一条带字段名的英文消息，例如“The email field is required.”。要在消息中显示不同的名称（例如用“email address”代替“email”），请设置字段的 `label`。要替换规则的消息，请直接在规则上链式调用 `.message(...)`：

```rust
#[laravel::input]
pub struct StoreUser {
    #[validate(
        required.message("Please enter your :attribute."),
        email,
        label = "email address",
    )]
    email: String,
}
```

现在，缺失邮箱会显示“Please enter your email address.”，而无效邮箱会显示“The email address field must be a valid email address.”。标签仅更改消息文本，不会改变 `errors` 中的字段键名。

当一条规则的消息提到另一个字段时，它也会使用那个字段的标签。例如，如果 `starts_on` 的标签是“arrival date”，`ends_on` 的标签是“departure date”，则 `ends_on` 上的 `after(starts_on)` 规则失败时会显示“The departure date field must be a date after arrival date.”。

对于列表，将检查整个列表的规则（如 `distinct`）放在字段上，将检查单个条目的规则放在 `each(...)` 内。你可以为这两种规则设置自定义消息，也可以在 `each(...)` 上链式调用 `.label(...)` 来命名条目：

```rust
#[laravel::input]
pub struct StoreArticle {
    #[validate(
        max_items(10).message("Choose at most :max tags."),
        distinct.message("Choose a different name for each tag."),
        each(
            required.message("Tag #:position can't be blank."),
            max_length(50).message(":Attribute #:position must be at most :max characters."),
        )
        .label("tag"),
    )]
    tags: Vec<String>,
}
```

消息中可以使用以下占位符：

| 占位符 | 值 |
| --- | --- |
| `:attribute` | 字段的标签。若未设置，则为拆词后的名称，例如 `last_name` 显示为“last name” |
| `:Attribute`, `:ATTRIBUTE` | 首字母大写或全大写的标签 |
| `:min`, `:max`, `:digits` | 规则的边界值或位数 |
| `:other`, `:date` | 规则所比较的另一个字段的标签 |
| `:value`, `:values` | 规则所比较的值 |
| `:format` | `date_format` 的格式 |
| `:index`, `:position` | 列表项从 0 开始的索引，或从 1 开始的位置 |

即使没有规则，字段的类型本身也会检查其值。例如，`u32` 字段会拒绝 `"two"`，`Uuid` 字段会拒绝非 UUID 的文本。要替换该类型检查的消息，请在字段上设置 `invalid`（或对于列表项在 `each(...)` 上链式调用 `.invalid(...)`）：

```rust
use laravel::str::Uuid;

#[laravel::input]
pub struct StoreTickets {
    #[validate(invalid = "Enter a whole number of tickets.")]
    quantity: u32,
    #[validate(invalid = "That event ID isn't valid.")]
    event_id: Uuid,
}
```

`invalid` 消息仅替换值不符合字段类型时的消息。你声明的规则（如 `required` 或 `max_length`）失败时仍保留它们各自的消息。

<a name="custom-rules"></a>
## 自定义规则

当内置规则无法满足需求时，可以编写自己的规则。实现 `ValidationRule` 并在 `#[validate(...)]` 中使用该规则即可，无需在任何地方注册：

```rust
use laravel::validation::{Field, RuleError, ValidationRule};

pub struct Slug;

impl ValidationRule for Slug {
    async fn validate(&self, field: &Field<'_>) -> Result<(), RuleError> {
        match field.value.and_then(|value| value.as_str()) {
            Some(value) if value.chars().all(|c| c.is_ascii_lowercase() || c == '-') => Ok(()),
            _ => Err(field.reject("The :attribute field must be a slug.")),
        }
    }
}

#[laravel::input]
pub struct StoreArticle {
    #[validate(required, max_length(100), Slug)]
    slug: String,
}
```

自定义规则可以是任意 Rust 表达式，例如 `Slug`、`my_package::Slug` 或 `Slug::new().max_length(50)`。要在代码中（例如在 [`rules` 函数](#adding-rules-from-the-request)中）添加自定义规则，请使用 `Rule::custom(Slug)` 包装它。

`Field` 提供了规则检查所需的信息：

- `value` 是提交的 `InputValue`，当字段缺失时为 `None`。它同样持有文本、数字、布尔值、数组、对象和上传的文件，因此自定义规则可以使用 `value.as_file()` 检查文件或使用 `value.as_str()` 读取文本。
- `name` 是字段的路径，例如 `items.7.slug`。
- `get("other")` 读取同一结构体中的另一个字段，当请求未发送该字段时返回 `None`。在地址列表或映射中，`get("country")` 读取同一地址的国家。使用“点号”表示法可深入嵌套对象，如 `get("shipping.country")`。
- `input` 是整个请求的输入，用于读取当前对象之外的字段，例如从列表项内部读取顶层字段。

`get` 和 `input` 都使用请求发送的字段名（例如带有 `#[serde(rename_all = "camelCase")]` 的结构体使用 `"shippingCountry"`），并返回 `InputValue` 值。例如，下面这条规则读取它所检查地址的国家：

```rust
impl ValidationRule for PostalCode {
    async fn validate(&self, field: &Field<'_>) -> Result<(), RuleError> {
        let country = field.get("country").and_then(|value| value.as_str());

        // Check the postal code's format for the country...

        Ok(())
    }
}
```

返回 `Ok(())` 接受该值，或返回 `Err(field.reject(message))` 拒绝它。Laravel 会在你的规则消息中填充以下占位符：

| 占位符 | 值 |
| --- | --- |
| `:attribute` | 字段的标签，或拆词后的名称，例如 `postal_code` 显示为“postal code” |
| `:Attribute`, `:ATTRIBUTE` | 首字母大写或全大写的同一名称 |
| `:index`, `:position` | 对于列表中的条目，从 0 开始的索引或从 1 开始的位置 |

要添加你自己的占位符，请构建一个 `Message` 并使用 `with` 为每个占位符赋值。例如，`PostalCode` 规则可以指出邮政编码格式不匹配的国家：

```rust
use laravel::validation::Message;

return Err(field.reject(
    Message::new("The :attribute doesn't match the format for :country.")
        .with("country", country),
));
```

要为单个字段替换自定义规则的消息，请像内置规则一样在规则上链式调用 `.message(...)`。替换消息中同样可以使用你自己的占位符：

```rust
#[validate(required, Slug.message("Choose a valid :attribute."))]
slug: String,
```

与大多数内置规则一样，自定义规则会跳过缺失字段、空白字符串以及可空字段上的 `null`。若要同时检查这些值，请让规则的 `implicit` 方法返回 `true`。

<a name="async-rules"></a>
### 异步检查

规则是异步的，因此规则可以查询数据库或发送 HTTP 请求，并使用 `?` 返回它们的错误。假设你的应用有一个 `BlockedDomain` 模型，用于记录注册时不接受的邮箱域名。`unique(BlockedDomain::domain)` 规则会将整个地址与列进行比较，因此这条规则只查找 `@` 后面的部分：

```rust
use laravel::validation::{Field, RuleError, ValidationRule};

use crate::models::BlockedDomain;

pub struct AllowedEmailDomain;

impl ValidationRule for AllowedEmailDomain {
    async fn validate(&self, field: &Field<'_>) -> Result<(), RuleError> {
        let Some((_, domain)) = field
            .value
            .and_then(|value| value.as_str()?.rsplit_once('@'))
        else {
            return Ok(());
        };

        let blocked = BlockedDomain::query()
            .filter(BlockedDomain::domain.eq(domain.to_lowercase()))
            .exists()
            .await?;

        if blocked {
            return Err(field.reject("The :attribute uses a domain we don't accept."));
        }

        Ok(())
    }
}

#[laravel::input]
pub struct Register {
    #[validate(bail, required, email, AllowedEmailDomain)]
    email: String,
}
```

请将开销低的规则放在前面并加上 `bail`，使已经无效的输入根本不会触及查询。通过 `?` 返回的错误（如数据库故障）会中止验证并到达你的错误处理器，而不会显示为字段错误。

<a name="testing"></a>
## 测试

应用的[测试客户端](testing.md)提供了用于验证错误的断言。它们会从 JSON 响应或重定向后的 Session 会话中读取错误：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn a_post_needs_a_title(app: Application) {
    app.post("/posts")
        .json(json!({ "title": "", "body": "Hello, world." }))
        .await
        .assert_status(422)
        .assert_invalid(&["title"])
        .assert_invalid_messages(&[("title", "required")])
        .assert_valid(&["body"]);
}
```

`assert_invalid_messages` 检查每个字段是否包含指定文本的错误。`assert_valid(&[])` 检查是否完全没有错误。对于[包含多个表单的页面](#pages-with-several-forms)，请使用 `assert_invalid_in("login", &["email"])` 检查命名表单的错误。

验证失败的浏览器表单会返回其来源页面。因此要测试表单，请使用 `from` 从该页面发送请求，然后检查重定向、错误以及 Laravel 闪存到 Session 会话中的输入：

```rust
app.post("/posts")
    .from("/posts/create")
    .form([("title", ""), ("body", "Hello, world.")])
    .await
    .assert_redirect_back_with_errors(&["title"])
    .assert_session_has_input("body", "Hello, world.");
```

要了解更多，请参阅测试指南的[重定向回上一页](testing.md#redirecting-back)章节。
