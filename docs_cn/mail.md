# 邮件

- [简介](#introduction)
- [配置](#configuration)
    - [邮件发送器](#mailers)
    - [Resend](#resend)
        - [模板与主题订阅](#transport-options)
    - [Amazon SES](#amazon-ses)
    - [故障转移](#failing-over)
    - [定义自己的邮件发送器](#defining-your-own-mailers)
- [编写可邮寄对象](#writing-mailables)
    - [自行构建消息](#building-the-message-yourself)
- [邮件视图](#mail-views)
    - [邮件组件](#mail-components)
    - [纯文本版本](#plain-text-versions)
    - [自定义布局](#customizing-the-layout)
    - [自定义组件](#customizing-the-components)
    - [预览邮件](#previewing-mail)
- [发送邮件](#sending-mail)
    - [收件人](#recipients)
    - [队列化邮件](#queueing-mail)
    - [在后台发送](#sending-in-the-background)
- [附件](#attachments)
    - [内嵌图片](#inline-images)
- [追踪与日志](#tracing-and-logging)
- [编写传输驱动](#writing-a-transport)
- [测试](#testing)

<a name="introduction"></a>
## 简介

发送诸如订单确认和密码重置之类的事务性邮件应当简洁且可预测。借助 `laravel::mail`，你可以将每种邮件表示为可邮寄结构体（mailable），由其字段填充邮件[视图](views.md)，并通过 Resend、Amazon SES 或自定义传输驱动进行投递。

Laravel 默认不内置 SMTP 传输驱动，但应用和扩展包可以通过[编写自定义传输驱动](#writing-a-transport)来添加它。

<a name="configuration"></a>
## 配置

邮件配置指定了默认邮件发送器（mailer）、发件人以及各个邮件发送器本身。要开始使用，请在 `.env` 中设置以下变量：

| 变量 | 设置项 | 默认值 |
| --- | --- | --- |
| `MAIL_MAILER` | 默认邮件发送器 | `log` |
| `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` | 所有未单独设置发件人的邮件所使用的默认发件人 | `hello@example.com`，名称取自 `APP_NAME` |
| `MAIL_QUEUE_CONNECTION`, `MAIL_QUEUE` | [队列邮件](#queueing-mail)发送到的队列连接与队列 | 默认队列连接和队列 |
| `MAIL_LOGO_URL` | [邮件页眉](#mail-views)中的图片 | 无，此时页眉显示 `APP_NAME` |

<a name="mailers"></a>
### 邮件发送器

每个邮件发送器通过一个传输驱动（transport）发送邮件：

| 传输驱动 | 说明 |
| --- | --- |
| `resend` | 通过 [Resend API](#resend) 发送。 |
| `ses` | 通过 [Amazon SES](#amazon-ses) 发送。需要启用 `ses` 特性。 |
| `log` | 将每封邮件写入应用日志而不实际发送。 |
| `failover` | 在[故障转移](#failing-over)时按顺序尝试邮件发送器，直到其中一个成功。 |

默认使用 `log` 邮件发送器，因此新建应用在你选择邮件服务商之前不会发送任何真实邮件。本地开发时请保持该设置。它会在 `info` 级别记录每封邮件的发件人、收件人、主题和纯文本正文，并在 `debug` 级别记录 HTML 正文，以便你查看应用将要发送的内容。

要通过默认之外的其他邮件发送器（例如 `ses`）发送单封邮件，请以 `mail::mailer` 开头，而不是 `mail::to`：

```rust
mail::mailer("ses").to(&customer).send(OrderShipped::new(order)?).await?;
```

<a name="resend"></a>
### Resend

[Resend](https://resend.com) 只需要一个 API 密钥且无需启用任何 Cargo 特性，因此它是从 `log` 邮件发送器切换到真实邮件的最短路径。将 `RESEND_API_KEY` 设置为你的 API 密钥，并选择该邮件发送器：

```ini
MAIL_MAILER=resend
RESEND_API_KEY=re_123
```

<a name="transport-options"></a>
#### 模板与主题订阅

Resend 可以将邮件设计存储为托管模板，并允许收件人按主题退订。`with` 可添加仅由 `resend` 传输驱动读取的选项：

```rust
use laravel::mail::{Message, resend};
use laravel::view::{data, view};

Message::new()
    .subject("Welcome to Acme")
    .with(
        resend::Template::new("welcome")
            .variable("CTA_LINK", "https://acme.test/start"),
    );

Message::new()
    .subject("What's new in October")
    .view(view("mail.changelog", data! { month => "October" }))
    .with(resend::Topic::new("product-updates"));
```

Resend 模板提供邮件正文，因此第一条消息没有设置 `view`、`html` 或 `text`。其他传输驱动会忽略 Resend 的选项，因此模板邮件在 SES 上会因没有正文可发送而失败。

<a name="amazon-ses"></a>
### Amazon SES

要通过 Amazon SES 发送邮件，请在 `Cargo.toml` 中启用 Laravel 的 `ses` 特性：

```toml
laravel-rust = { version = "0.1", features = ["ses"] }
```

`ses` 邮件发送器会读取 `AWS_DEFAULT_REGION`、`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` 和 `AWS_SESSION_TOKEN`。未设置时，它会使用 AWS SDK 的默认值，例如服务器的 IAM 角色。`SES_CONFIGURATION_SET` 会使每封邮件都携带该配置集发送：

```ini
MAIL_MAILER=ses
AWS_DEFAULT_REGION=us-east-1
SES_CONFIGURATION_SET=transactional
```

<a name="failing-over"></a>
### 故障转移

当你的服务商发生故障时，故障转移（failover）邮件发送器会通过备用通道发送。内置的 `failover` 邮件发送器会先尝试 `resend`，然后尝试 `ses`，并在其中一个失败时记录一条警告后再继续尝试下一个。要使用它，请将其选作默认邮件发送器：

```ini
MAIL_MAILER=failover
```

要按不同顺序或在指定邮件发送器之间进行故障转移，请[定义你自己的](#defining-your-own-mailers) `failover` 邮件发送器：

```rust
mail.add_mailer("failover", MailerConfig::failover(["ses", "resend"]));
```

<a name="defining-your-own-mailers"></a>
### 定义自己的邮件发送器

当你在默认设置之外还需要另一个邮件发送器时（例如用于营销邮件的第二个 Resend 账号），请创建一个 `src/config/mail.rs` [配置文件](configuration.md#config-files)。从已经包含上述邮件发送器的 `Mail::from_env` 开始，并添加你自己的配置：

```rust
// src/config/mail.rs
use laravel::config::mail::{Mail, Resend};
use laravel::config::{self, Env};

#[config::section]
fn mail(env: &Env) -> Mail {
    let mut mail = Mail::from_env(env);

    mail.add_mailer("marketing", Resend::new(env.require::<String>("RESEND_MARKETING_KEY")));

    mail
}
```

然后在 `src/config/mod.rs` 中添加该文件：

```rust
mod mail;
```

之后你就可以按名称通过该邮件发送器发送邮件，例如 `mail::mailer("marketing")`。

<a name="writing-mailables"></a>
## 编写可邮寄对象

可邮寄对象（mailable）是代表一类邮件的结构体，通常存放在 `src/mail.rs` 中。派生 `Mailable` 可将其字段直接暴露给对应的邮件视图。例如，假设你的应用有一个 `Order` [模型](models.md)：

```rust
use laravel::mail::Mailable;

#[derive(Mailable)]
#[mail(subject = "Your order has shipped")]
pub struct OrderShipped {
    pub order: Order,
    pub url: String,
}
```

邮件视图以结构体名称的短横线命名法（kebab-case）命名，因此 `OrderShipped` 会渲染 `resources/views/mail/order-shipped.html`。视图按字段名称读取每个字段（例如 `{{ order.id }}`），因此每个字段的类型都必须实现 `Serialize`。

默认情况下，`#[derive(Mailable)]` 会将该视图渲染为邮件的 HTML 正文，并自动从中生成对应的[纯文本版本](#plain-text-versions)，确保邮件客户端和垃圾邮件过滤器同时收到两种格式，而无需你维护两份独立的模板。

你可以使用 `#[mail(..)]` 中的选项自定义主题、HTML 视图和纯文本视图。如果省略 `subject`，Laravel 会将结构体名称转换为单词（例如 `"Order Shipped"`）。主题字符串还可以使用 `{field}` 占位符插值结构体字段，`view` 则用于覆盖默认模板路径：

```rust
#[derive(Mailable)]
#[mail(subject = "Order #{order_id} has shipped", view = "mail.shipped")]
pub struct OrderShipped {
    pub order_id: i64,
    pub url: String,
}
```

如果你更希望编写专用的纯文本模板而不是使用自动生成的文本正文，请在 `view` 旁边传入 `text`（或单独指定 `text` 以发送仅纯文本的邮件）：

```rust
#[derive(Mailable)]
#[mail(
    subject = "Your order has shipped",
    view = "mail.shipped",
    text = "mail.shipped-text",
)]
pub struct OrderShipped {
    pub order: Order,
    pub url: String,
}
```

当可邮寄对象需要计算字段（例如路由 URL 或格式化后的总金额）时，请在结构体上定义一个构造函数，这样调用方就不必每次发送邮件时都手动构建这些值。由于你在处理函数或队列任务内部构造可邮寄对象，构造函数可以访问 `route!`、`laravel::config()` 以及当前请求上下文：

```rust
use laravel::prelude::*;

impl OrderShipped {
    pub fn new(order: Order) -> laravel::Result<Self> {
        let url = route!(orders::show, &order)?;

        Ok(Self { order, url })
    }
}
```

你还可以注解结构体字段，直接在可邮寄对象上设置收件人和附件。`#[mail(to)]`、`#[mail(cc)]`、`#[mail(bcc)]` 和 `#[mail(reply_to)]` 接受任何可转换为[收件人](#recipients)的类型，同时保持该字段在模板中可用；而 `#[mail(attach)]` 会附加一个 [`Attachment`](#attachments)，且不会将其传入模板：

```rust
use laravel::mail::{Attachment, Mailable};

#[derive(Mailable)]
pub struct InvoicePaid {
    #[mail(to)]
    pub user: User,
    pub total: String,
    #[mail(attach)]
    pub pdf: Attachment,
}
```

<a name="building-the-message-yourself"></a>
### 自行构建消息

若需要标签、自定义请求头或随数据动态变化的消息，请自行实现 `Mailable`。其 `build` 方法返回要发送的 `Message`：

```rust
use laravel::mail::{Mailable, Message};
use laravel::prelude::*;
use laravel::view::{data, view};

pub struct OrderShipped {
    pub order: Order,
}

impl Mailable for OrderShipped {
    fn build(&self) -> laravel::Result<Message> {
        let url = route!(orders::show, &self.order)?;

        Ok(Message::new()
            .subject(format!("Order #{} has shipped", self.order.id))
            .view(view("mail.order-shipped", data! { order => self.order, url }))
            .tag("category", "shipping"))
    }
}
```

`Message` 是一个带有以下方法的构建器：

| 方法 | 设置项 |
| --- | --- |
| `from` | 发件人，替代 `MAIL_FROM_ADDRESS`。 |
| `reply_to` | 回复邮件发送到的地址。 |
| `to`, `cc`, `bcc` | 收件人，会追加到发送操作指定的收件人列表中。 |
| `subject` | 邮件主题。 |
| `view` | HTML 正文，以及从同一视图生成的文本正文。 |
| `html`, `text` | 单独设置 HTML 或纯文本正文，可来自 `View` 或字符串。 |
| `attach` | [附件](#attachments)。 |
| `embed` | [内嵌图片](#inline-images)。 |
| `header` | 自定义邮件头，例如 `List-Unsubscribe`。 |
| `tag` | 服务商随邮件存储的键值标签，用于筛选和 Webhook。 |
| `with` | 特定服务商的选项，例如 [Resend 模板](#transport-options)。 |

`build` 借用 `&self`，以便[邮件模拟](#testing)能够保留可邮寄对象供测试断言使用。请按引用传入字段（例如 `.to(&self.user)` 和 `.text(&self.summary)`），并在需要时克隆拥有所有权的值（例如 `.attach(self.pdf.clone())`，因为 `Attachment` 底层字节的共享克隆开销极低）。

由于 `Message` 本身也实现了 `Mailable`，你可以快速发送一次性邮件，而无需专门定义结构体：

```rust
use laravel::mail::{self, Message};

mail::to("ops@example.com")
    .send(Message::new().subject("Import finished").text("The nightly import finished."))
    .await?;
```

<a name="mail-views"></a>
## 邮件视图

邮件视图是存放在 `resources/views` 中的标准[视图](views.md)。继承 `laravel::mail.message` 会将你的邮件包裹在 Laravel 默认的响应式布局中，并附带品牌页眉（显示你的徽标或链接到 `APP_URL` 的 `APP_NAME`）以及页脚。将邮件正文放在 `content` 块中：

```html
<!-- resources/views/mail/order-shipped.html -->
{% extends "laravel::mail.message" %}
{% import "laravel::mail.components" as mail %}

{% block content %}
    <h1>Your order shipped</h1>
    <p>
        Thanks for shopping with us! We've packed up order #{{ order.id }} and handed it
        to the carrier.
    </p>
    <p>
        Use the tracking link below for the latest updates. It may take a few hours for
        the first scan to appear.
    </p>

    {% call mail.panel() %}
        <strong>Estimated delivery</strong><br>
        {{ order.eta }}
    {% endcall %}

    {{ mail.button("Track your order", url) }}
{% endblock %}
```

邮件视图在渲染时没有当前请求对象，因此它们不会收到 Session 会话、验证错误或通过 `laravel::view::share` 共享的数据。

要在页眉中显示你的徽标，请将 `MAIL_LOGO_URL` 设为一个公开 URL。请使用高度为 64 像素、宽度至多为 400 像素的 PNG 图片，因为 Gmail 和 Outlook 不会显示 SVG 图片。

<a name="mail-components"></a>
### 邮件组件

![一封包含预计送达日期范围和“Track your order”按钮的订单发货邮件](images/mail-order-shipped.webp)

Laravel 内置的邮件组件为邮件提供了简洁现代的设计，开箱即用且适用于大多数应用，省去了你手动折腾邮件 HTML 和内联样式的麻烦。如上所示，在每个使用它们的视图中从 `laravel::mail.components` 导入[宏组件](templates.md#components-with-macros)：

| 组件 | 显示内容 |
| --- | --- |
| `mail.button(label, url, color="primary", align="left")` | 按钮样式的链接：黑色，或当 `color` 为 `"secondary"` 时为带边框的白色。`align` 也支持 `"center"` 和 `"right"` |
| `{% call mail.panel() %}..{% endcall %}` | 用于突出显示内容的面板框 |
| `{% call mail.table() %}..{% endcall %}` | HTML `<table>` 的包装器 |
| `{% call mail.subcopy() %}..{% endcall %}` | 正文下方的小字说明。请将其放在 `subcopy` 块中 |
| `mail.header(name, url, logo=none)` | `laravel::mail.message` 显示的页眉行 |
| `{% call mail.footer() %}..{% endcall %}` | `laravel::mail.message` 显示的页脚行 |

`laravel::mail.message` 包含以下块：

| 块 | 内容 | 默认值 |
| --- | --- | --- |
| `content` | 邮件正文 | 空 |
| `subcopy` | 小字说明，例如按钮的 URL | 空 |
| `header` | 页眉行 | `mail.header(app_name, app_url, logo=mail_logo)` |
| `footer` | 页脚行 | `© {{ app_name }}. All rights reserved.` |
| `head` | `<head>` 中的额外标签 | 空 |

每个邮件视图都可以读取 `app_name`、`app_url` 和 `mail_logo`，它们分别来自 `APP_NAME`、`APP_URL` 和 `MAIL_LOGO_URL`。

<a name="plain-text-versions"></a>
### 纯文本版本

有些人以纯文本形式阅读邮件，而且垃圾邮件过滤器对同时包含文本正文的邮件信任度更高。`view` 会使用简化的组件标记渲染模板并将该 HTML 转换为纯文本，从而为每封邮件生成文本正文。上面的订单邮件会变成：

```text
Acme: https://acme.test

Your order shipped
==================

Order #42 is on its way.

    Arriving Friday

Track your order: https://acme.test/orders/42/track

© Acme. All rights reserved.
```

在第二次渲染期间，`mail_text` 变量为真，因此你自己的视图可以省略不适合纯文本的标记，例如 `{% if not mail_text %}<img src="..." alt="">{% endif %}`。要自行编写文本正文，请向 `text` 传入视图或字符串，或在派生的可邮寄对象上设置 `text` 选项。

<a name="customizing-the-layout"></a>
### 自定义布局

要为每封邮件提供相同的页脚、页眉或额外 CSS，请编写你自己的基础视图。继承 `laravel::mail.message` 并覆盖其块：

```html
<!-- resources/views/mail/base.html -->
{% extends "laravel::mail.message" %}
{% import "laravel::mail.components" as mail %}

{% block footer %}
    {% call mail.footer() %}
        Acme Inc. · <a href="{{ url('/settings/email') }}">Email preferences</a>
    {% endcall %}
{% endblock %}

{% block head %}
    <style>.content h1 { font-size: 20px; }</style>
{% endblock %}
```

然后继承你的基础视图，而不是 `laravel::mail.message`：

```html
<!-- resources/views/mail/order-shipped.html -->
{% extends "mail.base" %}
{% import "laravel::mail.components" as mail %}

{% block content %}
    <h1>Your order shipped</h1>

    {{ mail.button("Track your order", url) }}
{% endblock %}
```

生成的文本正文也会使用你的块。`head` 块中的 CSS 可以重新设置标题、段落、链接、列表和表格的样式。但它无法更改组件的颜色，因为某些邮件客户端会忽略 `<style>` 块，所以组件是内联设置样式的。要更改组件样式，请[复制组件](#customizing-the-components)。

<a name="customizing-the-components"></a>
### 自定义组件

要修改组件或布局框架本身，请从框架的 `resources/views/mail/` 目录将对应视图复制到 `resources/views/vendor/laravel/mail/`，保持文件名不变，然后编辑你的副本。Laravel 会优先使用你的副本：

| 框架视图 | 你的副本 |
| --- | --- |
| `laravel::mail.components` | `resources/views/vendor/laravel/mail/components.html` |
| `laravel::mail.message` | `resources/views/vendor/laravel/mail/message.html` |
| `laravel::mail.layout` | `resources/views/vendor/laravel/mail/layout.html` |

`components.html` 副本会整体替换所有组件，因此请保留你未修改的组件。在组件内部，`{% if mail_text %}` 用于选择文本渲染时的标记。

<a name="previewing-mail"></a>
### 预览邮件

在设计邮件时，你可以直接在浏览器中预览而不必实际发送它。派生了 `Mailable` 的结构体会自动实现 `IntoResponse`，因此开发路由可以直接返回可邮寄对象：

```rust
use laravel::prelude::*;

pub async fn preview(order: Order) -> laravel::Result<OrderShipped> {
    OrderShipped::new(order)
}
```

`Message` 和 `Email` 也实现了 `IntoResponse`。对于手动实现 `Mailable`（未使用 `#[derive(Mailable)]`）的可邮寄对象，请将其传给 `mail::render` 并返回渲染后的 `Email`：

```rust
use laravel::mail::{self, Email};
use laravel::prelude::*;

pub async fn preview(order: Order) -> laravel::Result<Email> {
    mail::render(OrderShipped::new(order)?)
}
```

两者在存在 HTML 正文时都会渲染 HTML 正文，对于纯文本邮件则会回退到纯文本正文。

<a name="sending-mail"></a>
## 发送邮件

要发送可邮寄对象，请使用 `mail::to` 指定收件人，然后调用 `queue`、`send` 或 `send_background`。大多数处理函数都应使用 `queue` 发送邮件，这样 HTTP 响应无需等待邮件服务商，且队列工作进程可以在发生瞬时故障时自动重试：

```rust
use laravel::mail;
use laravel::prelude::*;

use crate::mail::OrderShipped;
use crate::models::Order;

pub async fn ship(Params(id): Params<i64>) -> laravel::Result<Redirect> {
    let order = Order::query().with(Order::user).find_or_fail(id).await?;

    // Ship the order...

    mail::to(&order.user).queue(OrderShipped::new(order)?).await?;

    Ok(Redirect::back())
}
```

发送操作会获取可邮寄对象的所有权。如果你在发送后仍需继续使用某个值，请给可邮寄对象传入克隆，例如 `OrderShipped::new(order.clone())?`。

这三种投递方法都会在返回前立即渲染并验证邮件，因此模板错误或无效地址会在到达邮件服务商之前就在调用处暴露出来：

- **`queue`** 将渲染后的邮件推送到[队列](#queueing-mail)并立即返回，由队列工作进程负责投递，并提供能够跨越崩溃和部署的自动重试。
- **`send`** 同步投递邮件并等待服务商响应，适用于控制台命令或本身已处理重试的后台任务：

```rust
mail::to(&order.user).send(OrderShipped::new(order)?).await?;
```

- **`send_background`** 在进程内派生后台任务投递邮件，既不阻塞等待服务商，也不需要队列工作进程，但失败不会重试，也无法在重启后保留。

如果可邮寄对象已经通过 `#[mail(to)]` 定义了收件人，你可以完全跳过 `mail::to`，直接将可邮寄对象传给 `mail::queue`、`mail::send` 或 `mail::send_background`：

```rust
mail::queue(InvoicePaid { user, total, pdf }).await?;
```

<a name="recipients"></a>
### 收件人

`to`、`cc` 和 `bcc` 接受 `&str`、`String`、`(email, name)` 元组、`Address`，或它们的数组、`Vec` 或切片。要直接发送给你的用户，请实现一次 `From<&User> for Address`，例如放在 `src/models/user.rs` 中：

```rust
use laravel::mail::Address;

impl From<&User> for Address {
    fn from(user: &User) -> Self {
        Address::new(&user.email).with_name(&user.name)
    }
}
```

实现后，你可以将 `&User`（以及诸如 `&order.user` 或 `&team.members` 等已加载的关联关系、纯邮箱字符串、`(email, name)` 元组或它们的集合）传给 `to`、`cc` 和 `bcc`：

```rust
mail::to(&user);
mail::to(&order.user);
mail::to(("taylor@laravel.com", "Taylor Otwell"));
mail::to(["taylor@laravel.com", "james@laravel.com"]);
mail::to(&user).cc("sales@example.com").bcc("audit@example.com");
```

同样的转换也适用于 [`Authenticated<User>`](authentication.md#retrieving-the-logged-in-user)，因此处理函数可以直接发送给已登录用户。例如，假设你的应用定义了一个 `Welcome` 可邮寄对象：

```rust
use laravel::auth::Authenticated;

pub async fn resend_welcome(user: Authenticated<User>) -> laravel::Result<&'static str> {
    mail::to(&user).queue(Welcome).await?;

    Ok("We've sent the welcome email again.")
}
```

<a name="queueing-mail"></a>
### 队列化邮件

`queue` 会从[队列工作进程](queues.md#running-the-worker)发送邮件，并在服务商失败时重试。在 await 之前，你可以延迟发送邮件并选择其任务进入的队列。在上面的 `ship` 处理函数中：

```rust
use laravel::time::ToSpan;

mail::to(&order.user)
    .queue(OrderShipped::new(order)?)
    .delay(10.minutes())
    .on_connection("redis")
    .on_queue("mail")
    .await?;
```

Laravel 会在队列化时渲染邮件并使用你的应用密钥对其加密，因此密码重置链接和其他敏感信息在队列中是安全的。与所有任务一样，邮件会等待当前[数据库事务](queues.md#database-transactions)提交，若事务回滚则会将其丢弃。

邮件内容在队列化时即已固定，因此延迟发送的邮件会显示当时的订单状态。当邮件必须显示发送时刻的最新数据时，请自行分发一个[队列任务](queues.md)，在其中加载数据并调用 `send`：

```rust
use laravel::mail;
use laravel::queue::{Queueable, job};

#[derive(Queueable)]
pub struct SendDeliveryUpdate {
    pub order_id: i64,
}

#[job]
impl SendDeliveryUpdate {
    async fn handle(self) -> laravel::Result<()> {
        let order = Order::query()
            .with(Order::user)
            .find_or_fail(self.order_id)
            .await?;

        mail::to(&order.user).send(OrderShipped::new(order)?).await?;

        Ok(())
    }
}
```

<a name="sending-in-the-background"></a>
### 在后台发送

如果你想在不等待邮件服务商且不运行队列工作进程的情况下发送邮件，请调用 `send_background`。与 `send` 和 `queue` 不同，`send_background` 是同步的（无需 `.await`），因为它会立即渲染邮件并将投递交给进程内的后台任务：

```rust
mail::to(&order.user).send_background(OrderShipped::new(order)?)?;
```

如果在数据库事务内部调用，后台发送会等到事务提交后才投递邮件，任何投递错误都会自动报告。由于后台任务不会持久化，失败时不会重试，也无法在进程重启或部署后存活，因此对于必须可靠送达的邮件，请使用 [`queue`](#queueing-mail)。

<a name="attachments"></a>
## 附件

要为派生的可邮寄对象添加附件，请添加一个带有 `#[mail(attach)]` 注解的 `Attachment` 字段（或在[手动构建 `Message`](#building-the-message-yourself) 时链式调用 `.attach(..)`）：

```rust
use laravel::mail::{self, Attachment, Mailable};

#[derive(Mailable)]
#[mail(subject = "Invoice #{number}")]
pub struct InvoicePaid {
    pub number: i64,
    #[mail(attach)]
    pub invoice: Attachment,
    #[mail(attach)]
    pub terms: Attachment,
}

mail::to(&user)
    .queue(InvoicePaid {
        number,
        invoice: Attachment::from_bytes(pdf, format!("Invoice-{number}.pdf")),
        terms: Attachment::from_path("resources/terms.pdf"),
    })
    .await?;
```

一封邮件的所有附件总大小最大为 25 MiB。你可以在任何 `Attachment` 上链式调用 `.name(..)` 和 `.content_type(..)`，以覆盖显示给收件人的文件名和 MIME 类型（默认情况下，名称取自路径或 URL，MIME 类型根据扩展名推断）。

#### 从磁盘或 URL 附加文件

使用 `Attachment::from_path` 附加随应用一起发布的文件（相对于应用根目录），或使用 `Attachment::from_url` 通过 HTTPS 附加远程文件。两者都会在发送邮件时读取文件：

```rust
let terms = Attachment::from_path("resources/terms.pdf");

let guide = Attachment::from_url("https://acme.test/guides/onboarding.pdf")
    .name("Onboarding.pdf")
    .content_type("application/pdf");
```

#### 附加内存字节与上传文件

当你已经在内存中拥有文件内容（例如生成的 `Vec<u8>` 或 `String`）时，请使用 `Attachment::from_bytes`；要附加[上传的文件](requests.md#files)（例如已验证表单中的 `receipt` 字段），请使用 `Attachment::from_upload`：

```rust
let invoice = Attachment::from_bytes(pdf, format!("Invoice-{number}.pdf"));

let receipt = Attachment::from_upload(&form.receipt).await?;
```

#### 从文件存储附加文件

使用 `Attachment::from_storage`（针对默认[存储磁盘](filesystem.md)）或 `Attachment::from_storage_disk` 来附加存储在本地磁盘或 S3 上的文件。

`from_bytes` 和 `from_upload` 会将完整的文件字节序列化到队列邮件的任务载荷中，而存储附件仅存储文件路径，并在工作进程发送邮件时再读取文件。对于带有大文件的队列邮件，请先将上传文件保存到共享磁盘，然后使用 `from_storage_disk` 附加：

```rust
use laravel::auth::Authenticated;
use laravel::http::UploadedFile;
use laravel::mail::{self, Attachment, Mailable};
use laravel::prelude::*;

#[derive(Mailable)]
pub struct ContractReceived {
    #[mail(attach)]
    pub contract: Attachment,
}

#[laravel::input]
#[validate(authenticated)]
pub struct StoreContract {
    #[validate(required, mimes("pdf"))]
    contract: UploadedFile,
}

pub async fn store(
    user: Authenticated<User>,
    Valid(form): Valid<StoreContract>,
) -> laravel::Result<Redirect> {
    let path = form.contract.store("mail-attachments").disk("s3").await?;

    mail::to(&user)
        .queue(ContractReceived {
            contract: Attachment::from_storage_disk("s3", path)
                .name("Contract.pdf"),
        })
        .await?;

    Ok(Redirect::back())
}
```

由于 `store` 会生成随机文件名，请链式调用 `.name(..)` 以便收件人看到友好的文件名。请确保在邮件发送及所有重试完成前文件一直保留在磁盘上；之后可以通过存储生命周期规则或[定时任务](scheduling.md)清理旧附件。

<a name="inline-images"></a>
### 内嵌图片

要在邮件正文中显示图片而不是作为附件，请使用 `embed` 在指定内容 ID 下嵌入图片。HTML 正文或邮件视图随后可以通过 `cid:` URL 显示它：

```rust
use laravel::mail::{Attachment, Message};

Message::new()
    .subject("Welcome to Acme")
    .embed("logo", Attachment::from_path("resources/images/logo.png"))
    .html(r#"<img src="cid:logo" alt="Acme"><p>Thanks for signing up.</p>"#)
```

<a name="tracing-and-logging"></a>
## 追踪与日志

Laravel 会在 `mail.render` Span 和 `mail.send` Span 中[追踪](tracing.md)每封邮件。Span 会记录可邮寄对象的类型、邮件发送器和 ID，但不会记录邮箱地址、主题或正文。队列邮件的任务会延续将它入队的代码的追踪链路。每次成功发送还会在 `laravel::mail` 目标下写入一条 `debug` 日志，详见[框架日志行](logging.md#framework-log-lines)。

<a name="writing-a-transport"></a>
## 编写传输驱动

要通过其他服务商投递邮件，请实现 `laravel::mail::Transport` 特征（trait）。例如，下面这个 Postmark 传输驱动使用了 Laravel 的 [HTTP 客户端](http-client.md)，因此你可以使用 HTTP 模拟清晰地测试它：

```rust
use laravel::http::client;
use laravel::mail::{Email, SentMessage, Transport};
use serde::Deserialize;
use serde_json::json;

pub struct PostmarkTransport {
    pub token: String,
}

#[derive(Deserialize)]
struct Accepted {
    #[serde(rename = "MessageID")]
    id: String,
}

impl Transport for PostmarkTransport {
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        let to: Vec<String> = email.to().iter().map(ToString::to_string).collect();

        let accepted: Accepted = client::post("https://api.postmarkapp.com/email")
            .header("X-Postmark-Server-Token", &self.token)
            .json(json!({
                "From": email.from().to_string(),
                "To": to.join(","),
                "Subject": email.subject(),
                "HtmlBody": email.html(),
                "TextBody": email.text(),
            }))
            .ensure_successful()
            .await?
            .json()?;

        Ok(SentMessage::new(accepted.id))
    }
}
```

传输驱动接收的邮件已经由 Laravel 渲染并验证完毕。请从 `send` 返回服务商错误，以便队列工作进程重试失败的投递。来自 `ensure_successful` 的 `4xx` 响应（`408`、`409` 和 `429` 除外）会立即使邮件失败而不重试，因为重复请求只会收到相同的拒绝响应。

在 `src/app.rs` 中注册传输驱动并为其添加邮件发送器。驱动工厂会在该邮件发送器首次发送时延迟运行（如果你将可复用的传输驱动作为 crate 发布，请改在[服务提供者](packages.md#service-providers)中注册它）：

```rust
// src/app.rs
use laravel::Application;
use laravel::config::mail::MailerConfig;

pub struct PostmarkConfig {
    pub token: String,
}

Application::configure()
    .with_config(|config, env| {
        config.set(PostmarkConfig {
            token: env.get("POSTMARK_TOKEN").unwrap_or_default(),
        });

        config
            .mail
            .add_mailer("postmark", MailerConfig::custom("postmark"));
    })
    .with_services(|app| {
        app.mail().extend("postmark", async |app, _mailer| {
            let token = app.config().section::<PostmarkConfig>().token.clone();

            Ok(PostmarkTransport { token })
        });
    })
```

然后在 `.env` 中选择该邮件发送器并提供其令牌：

```ini
MAIL_MAILER=postmark
POSTMARK_TOKEN=pm_123
```

自定义传输驱动还可以通过实现 `TransportOption` 来定义特定于服务商的选项（类似于 Resend 的模板和主题订阅）：

```rust
use laravel::mail::TransportOption;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct MessageStream(pub String);

impl TransportOption for MessageStream {
    const NAME: &'static str = "postmark.message_stream";
}
```

在构建 `Message` 时通过 `with` 附加该选项，然后在传输驱动的 `send` 方法内使用 `email.option` 读取它：

```rust
// When building the message...
Message::new()
    .subject("Product updates")
    .view(view("mail.updates", data! {}))
    .with(MessageStream("broadcast".into()));

// Inside PostmarkTransport::send...
let stream = email
    .option::<MessageStream>()?
    .map(|option| option.0)
    .unwrap_or_else(|| "outbound".into());
```

<a name="testing"></a>
## 测试

测试发送邮件的代码时，你希望确认发送了哪封邮件以及发给了谁，而无需真正连接服务商。`mail::fake()` 会记录邮件而不实际发送。该模拟对象会将每个可邮寄对象连同其渲染出的邮件一起保留，因此你的断言既可以检查可邮寄对象的字段，也可以检查视图内容。它还会读取通过 `from_path` 或 `from_storage` 附加的文件，因此模板错误或缺失附件会导致测试失败——即使是队列化的邮件也是如此：

```rust
use laravel::mail;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn shipping_an_order_emails_the_customer(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let order = create!(Order { user_id: user.id, total: 2500 }).await?;

    let mail = mail::fake();

    app.post(format!("/orders/{}/ship", order.id)).await.assert_redirect();

    mail.assert_queued_where::<OrderShipped>(|queued| {
        queued.mailable().order.id == order.id
            && queued.has_to("taylor@laravel.com")
    });

    Ok(())
}
```

`send` 和 `send_background` 计为已发送（sent），`queue` 计为已入队（queued）：

| 方法 | 断言或返回内容 |
| --- | --- |
| `assert_sent::<T>()`, `assert_queued::<T>()` | 类型为 `T` 的可邮寄对象至少发送或入队过一次 |
| `assert_sent_where::<T>(predicate)`, `assert_queued_where::<T>(predicate)` | 已发送或已入队的类型为 `T` 的邮件满足谓词 |
| `assert_sent_times::<T>(count)`, `assert_queued_times::<T>(count)` | 类型为 `T` 的可邮寄对象恰好发送或入队了 `count` 次 |
| `assert_not_sent::<T>()` | 未发送或入队过类型为 `T` 的可邮寄对象 |
| `assert_nothing_sent()` | 未发送或入队过任何邮件 |
| `sent::<T>()`, `queued::<T>()` | 按顺序返回每封已发送或已入队的类型为 `T` 的邮件及其可邮寄对象 |

传给 `assert_sent_where` 或 `assert_queued_where` 的谓词接收记录的邮件，该邮件提供 `subject()`、`html()`、`text()`、`has_to`、`has_cc`、`has_bcc` 和 `mailable()`，用于同时检查渲染后的消息和原始可邮寄对象的字段：

```rust
mail.assert_sent_where::<OrderShipped>(|sent| {
    sent.has_to("taylor@laravel.com")
        && sent.has_cc("sales@example.com")
        && sent.subject() == "Your order has shipped"
        && sent.html().is_some_and(|html| html.contains("Track your order"))
        && sent.mailable().order.id == order.id
});
```

对于已入队的邮件，谓词还可以通过 `connection()`、`queue()` 和 `delay()` 验证配置的队列连接、队列名称和延迟时间：

```rust
mail.assert_queued_where::<OrderShipped>(|queued| {
    queued.connection() == "redis"
        && queued.queue() == "mail"
        && queued.delay() == 10.minutes()
});
```

要独立测试可邮寄对象而不经过路由，请使用 `mail::render` 渲染它并检查返回的 `Email`：

```rust
let email = mail::render(OrderShipped::new(order)?)?;

assert_eq!(email.subject(), "Your order has shipped");
assert!(email.text().unwrap().contains("Order #42 is on its way."));
```
