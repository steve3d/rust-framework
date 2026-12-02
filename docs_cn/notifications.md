# 通知

- [简介](#introduction)
- [编写通知](#writing-notifications)
    - [邮件消息](#mail-messages)
    - [短信消息](#sms-messages)
    - [Slack 消息](#slack-messages)
- [可通知对象](#notifiables)
- [发送通知](#sending-notifications)
    - [队列化通知](#queueing-notifications)
- [为每个可通知对象选择通道](#choosing-channels)
- [扩展包通道](#package-channels)
    - [通过扩展包通道发送](#sending-through-a-package-channel)
    - [编写通道](#writing-a-channel)
- [测试](#testing)

<a name="introduction"></a>
## 简介

当客户支付发票时，你可能需要向他们发送电子邮件、发送短信，并将付款信息发布到其团队的 Slack 频道。通知（Notification）只需描述一次该事件并为每个通道构建消息，Laravel 就会将这些消息投递给你指定的每位用户或团队。

Laravel 支持通过电子邮件、短信、Slack 以及诸如 Discord 等[自定义扩展包通道](#package-channels)发送通知。电子邮件使用[邮件](mail.md)功能，短信使用 [SMS](sms.md) 功能，并继承这些指南中的配置和队列设置，因此请先配置好你打算使用的每个通道。

通知应保持简短且侧重于信息提示。要发送带有独立布局和附件的单封邮件（例如订单收据），请直接发送[可邮寄对象](mail.md)。

<a name="writing-notifications"></a>
## 编写通知

每个通知都是一个保存消息所需数据的结构体，并配有一个带有 `#[notification]` 注解的 `impl` 块。为通知支持的每个通道定义一个 `mail`、`sms` 或 `slack` 方法，通常存放在 `src/notifications.rs` 等模块中。

例如，假设你的应用有一个 `Invoice` [模型](models.md)和一个 `InvoicePaidEmail` [可邮寄对象](#mail-messages)。下面这个通知会在用户的发票支付后提醒他们：

```rust
use laravel::mail::Mailable;
use laravel::notification;

use crate::mail::InvoicePaidEmail;

pub struct InvoicePaid {
    pub invoice: Invoice,
}

#[notification]
impl InvoicePaid {
    fn mail(&self, user: &User) -> impl Mailable {
        InvoicePaidEmail { name: user.name.clone(), invoice_id: self.invoice.id }
    }

    fn sms(&self, _user: &User) -> String {
        format!("Invoice #{} is paid. Thanks!", self.invoice.id)
    }
}
```

每个方法的第二个参数是接收消息的可通知对象（notifiable），这里是 `&User`。同一个 `impl` 中的所有方法都接收相同的可通知对象类型。如果还要向团队发送该通知，请像 [Slack 示例](#slack-messages)中那样编写第二个方法接收 `&Team` 的 `#[notification]` `impl` 块。

通道方法是同步的，因此在发送通知前请先加载好所需的任何关联模型或数据。由于 Laravel 会在分发通知的处理函数或任务中调用这些方法，因此路由 URL、配置和[上下文值](context.md)都可以直接使用。如果某个通道方法可能会失败（例如生成路由 URL 时），请改用返回 `laravel::Result`；任何错误都会在投递任何消息之前中止发送。

与[可邮寄对象](mail.md#writing-mailables)一样，通知拥有其数据的所有权，以便[模拟对象](#testing)能够为测试保留它。如果你在发送后仍需使用某个值，请将其克隆到通知中，例如 `InvoicePaid { invoice: invoice.clone() }`。

<a name="mail-messages"></a>
### 邮件消息

`mail` 返回单个可通知对象收到的邮件。它可以是派生的可邮寄对象、[自行构建消息](mail.md#building-the-message-yourself)的可邮寄对象，或是一个 `Message`。`InvoicePaidEmail` 是一个派生的可邮寄对象，它会使用 `name` 和 `invoice_id` 渲染 `resources/views/mail/invoice-paid-email.html`：

```rust
use laravel::mail::Mailable;

#[derive(Mailable)]
#[mail(subject = "Invoice #{invoice_id} is paid")]
pub struct InvoicePaidEmail {
    pub name: String,
    pub invoice_id: i64,
}
```

Laravel 会自动将可通知对象的邮箱地址附加为收件人，因此可邮寄对象无需指定 `to`。要了解更多关于视图、主题和附件的内容，请参阅[邮件](mail.md#writing-mailables)指南。

<a name="sms-messages"></a>
### 短信消息

`sms` 以 `String` 或 `&str` 形式返回短信文本，默认从你的 `SMS_FROM` 号码发出。要从其他号码发送，请改用返回 `sms::Message`：

```rust
use laravel::sms;

fn sms(&self, _user: &User) -> sms::Message {
    sms::Message::new(format!("Invoice #{} is paid.", self.invoice.id)).from("+15555550199")
}
```

<a name="slack-messages"></a>
### Slack 消息

`slack` 返回一个 [`slack::Message`](slack.md#writing-messages)，其中包含区块（section）和按钮等组件。Slack 消息通常发送给团队的频道，而不是单个用户。例如，假设你的应用有一个带有 `slack_channel_id` 列的 `Team` 模型：

```rust
use laravel::notification;
use laravel::prelude::*;
use laravel::slack::{Button, Message, Section};

#[notification]
impl InvoicePaid {
    fn slack(&self, _team: &Team) -> laravel::Result<Message> {
        let url = route!(invoices::show, &self.invoice)?;
        let amount = format!("${:.2}", self.invoice.total as f64 / 100.0);

        Ok(Message::new(format!("Invoice #{} is paid", self.invoice.id))
            .section(Section::new("Invoice paid.").field("Amount", amount))
            .actions([Button::link("View invoice", url)]))
    }
}
```

消息会发送到团队的 [Slack 路由](#notifiables)。要设置 Slack 应用并处理按钮点击，请参阅 [Slack 指南](slack.md)。

<a name="notifiables"></a>
## 可通知对象

可通知对象（notifiable）是接收通知的类型，例如 `User` 或 `Team`。为其支持的每个通道实现 `ReceivesMail`、`ReceivesSms` 或 `ReceivesSlack`，以提供其邮箱地址、电话号码或 [Slack 路由](slack.md#routing-notifications)。假设你的用户表有一个可空的 `phone` 列：

```rust
use laravel::mail::Address;
use laravel::notification::{ReceivesMail, ReceivesSlack, ReceivesSms};
use laravel::slack::Route;
use laravel::sms::PhoneNumber;

impl ReceivesMail for User {
    fn mail_address(&self) -> Option<Address> {
        Some(Address::new(&self.email).with_name(&self.name))
    }
}

impl ReceivesSms for User {
    fn sms_number(&self) -> Option<PhoneNumber> {
        self.phone.as_deref().map(PhoneNumber::new)
    }
}

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        self.slack_channel_id.as_deref().map(Route::channel)
    }
}
```

当其中某个方法返回 `None` 时，发送操作会为该可通知对象跳过该通道而不会报错。注册时未填电话号码的用户仍然会收到电子邮件。

可通知对象必须为其通知所构建的每一个通道提供实现。将 `InvoicePaid` 发送给未实现 `ReceivesSms` 的类型将无法通过编译。

<a name="sending-notifications"></a>
## 发送通知

要发送通知，请使用 `notification::to` 指定收件人，然后调用 `queue` 或 `send`。大多数处理函数都应将通知[加入队列](#queueing-notifications)，以免 HTTP 响应等待外部服务提供商。下面这个处理函数为发票扣款并通知客户：

```rust
use laravel::notification;
use laravel::prelude::*;

use crate::models::Invoice;
use crate::notifications::InvoicePaid;

pub async fn pay(Params(id): Params<i64>) -> laravel::Result<Redirect> {
    let invoice = Invoice::query()
        .with(Invoice::user)
        .find_or_fail(id)
        .await?;

    // Charge the invoice...

    notification::to(&invoice.user)
        .queue(InvoicePaid { invoice: invoice.clone() })
        .await?;

    Ok(Redirect::back())
}
```

`send` 会立即投递消息并等待每个服务提供商接受。`to` 接受单个可通知对象的引用、可通知对象的切片或 `Vec`、引用的 `Vec`、[`Authenticated<User>`](authentication.md#retrieving-the-logged-in-user)，或已加载的[关联关系](model-relationships.md#eager-loading)（如 `&invoice.user` 或 `&team.members`）。要同时通知多个团队：

```rust
let teams = Team::all().await?;

notification::to(&teams).send(WeeklySummary { report }).await?;
```

当单个通知为多个可通知对象类型实现了 `#[notification]` 时，Rust 无法从 `&Vec<T>`、`&Authenticated<T>` 或已加载的关联包装器中推断目标类型。在这种情况下，请改传切片或对包装器解引用：

```rust
let teams = Team::all().await?;

notification::to(teams.as_slice()).send(InvoicePaid { invoice }).await?;
```

<a name="queueing-notifications"></a>
### 队列化通知

`queue` 会从[队列工作进程](queues.md#running-the-worker)发送消息，并在服务提供商失败时重试每条消息，因此在队列化通知之前请先启动工作进程。在 await `queue` 之前，你可以延迟消息并选择任务进入的队列：

```rust
use laravel::time::ToSpan;

notification::to(&user)
    .queue(InvoicePaid { invoice })
    .delay(5.minutes())
    .on_queue("notifications")
    .await?;
```

与[队列邮件](mail.md#queueing-mail)和[队列短信](sms.md#queueing-messages)一样，`queue` 会为每个可通知对象和每个通道各分发一个任务。三位用户和两个通道会生成六个任务，失败的短信只会重试那条短信，而不会重发邮件。

如果不指定 `on_connection` 和 `on_queue`，邮件任务使用 `MAIL_QUEUE_CONNECTION` 和 `MAIL_QUEUE`，短信任务使用 `SMS_QUEUE_CONNECTION` 和 `SMS_QUEUE`，而 Slack 和扩展包通道任务使用默认连接和默认队列。

如果你在[数据库事务](database.md#transactions)内将通知加入队列，Laravel 会等到事务提交后才分发任务。如果事务回滚，队列化的通知会被丢弃，从而确保用户绝不会收到未保存更改的通知。

<a name="choosing-channels"></a>
## 为每个可通知对象选择通道

默认情况下，通知会通过其 `#[notification]` 块中定义的每个通道进行投递。然而，你可能希望允许个别用户选择开启或关闭特定通道，或者根据通知数据决定使用哪些通道。要按收件人控制投递，请在通知中添加一个 `channels` 方法。例如，假设你的用户表有一个在设置页面中配置的 `sms_alerts` 列：

```rust
use laravel::notification;
use laravel::notification::{Mail, Selected, Sms};

#[notification]
impl InvoicePaid {
    // `mail` and `sms` as before...

    fn channels(&self, user: &User, channels: &mut Selected<Self, User>) {
        channels.add(Mail);

        if user.sms_alerts && self.invoice.total >= 10_000 {
            channels.add(Sms);
        }
    }
}
```

`channels` 会为每个可通知对象运行一次，早于 Laravel 构建任何消息。它不能等待或失败，因此无法查询数据库。请在发送前将所需数据加载到可通知对象或通知上。

<a name="package-channels"></a>
## 扩展包通道

用户可能需要通过 Laravel 未内置的通道（如 Discord）接收通知。扩展包可以添加该通道，而你的通知可以像构建邮件和短信那样构建其消息。

<a name="sending-through-a-package-channel"></a>
### 通过扩展包通道发送

要通过扩展包通道发送通知，请在 `#[notification]` `impl` 中使用 `#[via(..)]` 加上通道类型注解一个方法。例如，假设 `discord_notifications` 扩展包提供了一个将 `DiscordMessage` 发送到 Webhook URL 的 `Discord` 通道：

```rust
use discord_notifications::{Discord, DiscordMessage};
use laravel::notification;
use laravel::notification::Receives;

#[notification]
impl InvoicePaid {
    // `mail` and `sms` as before...

    #[via(Discord)]
    fn discord(&self, _user: &User) -> DiscordMessage {
        DiscordMessage::new(format!("Invoice #{} is paid.", self.invoice.id))
    }
}
```

可通知对象需要实现 `Receives<Discord>`，其 `route` 方法返回扩展包定义的目标值。假设你的用户表有一个可空的 `discord_webhook_url` 列：

```rust
impl Receives<Discord> for User {
    fn route(&self) -> Option<String> {
        self.discord_webhook_url.clone()
    }
}
```

与内置通道一样，只要 `Receives<Discord>::route` 返回 `Some`，扩展包通道就会默认包含在内。如果你的通知定义了 [`channels`](#choosing-channels) 方法来按收件人选择通道，请通过将通道类型传给 `channels.add` 来包含该扩展包通道：

```rust
use discord_notifications::Discord;
use laravel::notification;
use laravel::notification::{Mail, Selected};

#[notification]
impl InvoicePaid {
    // `mail`, `sms`, and `discord` as before...

    fn channels(&self, user: &User, channels: &mut Selected<Self, User>) {
        channels.add(Mail);

        if user.discord_alerts {
            channels.add(Discord);
        }
    }
}
```

向 `channels.add` 传入通道类型是经过类型检查的：只有当通知定义了 `#[via(Discord)]` 方法且可通知对象实现了 `Receives<Discord>` 时，代码才能通过编译。

<a name="writing-a-channel"></a>
### 编写通道

通道是一个在其 `impl` 上带有 `#[notification::channel]` 的单元结构体。该 `impl` 包含一个异步 `send` 函数，它接收一个路由和一条消息，并在服务提供商接受该消息后返回。下面是该扩展包提供的 Discord 通道示例：

```rust
use laravel::http::client;
use laravel::notification;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy)]
pub struct Discord;

#[derive(Serialize, Deserialize)]
pub struct DiscordMessage {
    pub content: String,
}

impl DiscordMessage {
    pub fn new(content: impl Into<String>) -> Self {
        Self { content: content.into() }
    }
}

#[notification::channel(name = "discord")]
impl Discord {
    async fn send(webhook_url: String, message: DiscordMessage) -> laravel::Result<()> {
        client::post(webhook_url).json(&message).ensure_successful().await?;

        Ok(())
    }

    fn check(message: &DiscordMessage) -> laravel::Result<()> {
        if message.content.chars().count() > 2000 {
            return Err(laravel::abort_with(
                500,
                "a Discord message holds at most 2,000 characters",
            ));
        }

        Ok(())
    }
}
```

`send` 的参数类型将成为通道的路由类型和消息类型。两者都必须实现 `Serialize` 和 `Deserialize`，因为队列任务会存储它们。`send` 在应用上下文中运行，因此它可以读取配置并解析服务，例如保存 API 令牌的[配置节](configuration.md#your-own-config-sections)。

可选的 `check` 函数会在通知构建每条消息时运行。这样一来，服务提供商本会拒绝的消息就会在发送代码和测试中直接失败，而不会等到队列工作进程才失败。请用它来检查服务提供商文档规定的限制，例如 Discord 的 2,000 个字符限制。

当你为自定义通道队列化通知时，Laravel 会在队列任务载荷中记录通道的 `name`，以便工作进程知道应调用哪个通道的 `send` 函数。如果省略 `name`，Laravel 默认使用结构体的完整 Rust 模块路径（例如 `discord_notifications::channels::Discord`）。

为通道指定显式的 `name` 可以将队列任务与你的模块布局解耦。这样，如果你日后将该结构体移动到其他模块或重命名它，已经在队列中的任务仍能继续运行而不会失败：

```rust
#[notification::channel(name = "discord")]
impl DiscordWebhook {
    async fn send(webhook_url: String, message: DiscordMessage) -> laravel::Result<()> {
        // ...
    }
}
```

<a name="testing"></a>
## 测试

大多数测试应当检查你的代码是否发送了通知，而不是检查服务提供商是否送达了通知。`notification::fake()` 会记录通知而不是实际发送它们。模拟对象仍会像真实发送一样构建并渲染每条消息，因此模板错误或无效的电话号码都会导致测试失败：

```rust
use laravel::model::create;
use laravel::notification;
use laravel::testing::prelude::*;

#[laravel::test]
async fn paying_an_invoice_notifies_the_customer(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let invoice = create!(Invoice { user_id: user.id, total: 120_000 }).await?;

    let notifications = notification::fake();

    app.post(format!("/invoices/{}/pay", invoice.id)).await.assert_redirect();

    notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
        sent.notification().invoice.id == invoice.id && sent.sms().is_none()
    });

    Ok(())
}
```

传给谓词的每个 `SentNotification` 都通过 `notification()` 暴露原始通知，并通过 `queued()` 检查它是队列化发送还是同步发送。你还可以使用 `mail()` 检查渲染后的邮件，或使用 `mailable::<M>()` 检查构建它的可邮寄结构体：

```rust
notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
    sent.queued()
        && sent
            .mail()
            .is_some_and(|email| email.subject() == format!("Invoice #{} is paid", invoice.id))
        && sent.mailable::<InvoicePaidEmail>().is_some_and(|mail| mail.name == user.name)
});
```

当某可通知对象跳过了某个通道时，对应的通道访问器会返回 `None`（例如上面的 Taylor 没有电话号码，因此 `sent.sms()` 为 `None`）。当发送了短信时，请使用 `sms()` 检查消息：

```rust
notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
    sent.sms().is_some_and(|sms| sms.text().contains("Thanks!"))
});
```

对于 Slack 和自定义扩展包通道，请将通道类型传给 `message::<C>()` 以检查构建的消息：

```rust
use discord_notifications::Discord;
use laravel::notification::Slack;

notifications.assert_sent_to_where::<InvoicePaid>(&team, |sent| {
    sent.message::<Slack>()
        .is_some_and(|message| message.text().contains(&format!("Invoice #{}", invoice.id)))
});

notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
    sent.message::<Discord>()
        .is_some_and(|message| message.content.contains(&format!("Invoice #{}", invoice.id)))
});
```

该模拟对象提供以下断言方法：

| 方法 | 断言或返回内容 |
| --- | --- |
| `assert_sent::<T>()` | 类型为 `T` 的通知至少发送或队列化过一次 |
| `assert_sent_to::<T>(&notifiable)` | 向该可通知对象发送或队列化过类型为 `T` 的通知 |
| `assert_sent_to_where::<T>(&notifiable, predicate)` | 向该可通知对象发送的类型为 `T` 的通知满足谓词 |
| `assert_not_sent_to::<T>(&notifiable)` | 未向该可通知对象发送或队列化过类型为 `T` 的通知 |
| `assert_sent_where::<T>(predicate)` | 针对某个可通知对象的类型为 `T` 的通知满足谓词 |
| `assert_sent_times::<T>(count)` | 类型为 `T` 的通知恰好送达了 `count` 个可通知对象 |
| `assert_not_sent::<T>()` | 未发送或队列化过类型为 `T` 的通知 |
| `assert_nothing_sent()` | 未发送或队列化过任何通知 |
| `sent::<T>()` | 按顺序返回每个类型为 `T` 的 `SentNotification` 及其通知 |

模拟对象同时记录同步发送和队列化的通知；请使用 `SentNotification::queued()` 来区分它们。

当通知模拟处于激活状态时，通知不会到达[邮件模拟](mail.md#testing)或[短信模拟](sms.md#testing)。未激活通知模拟时，这些模拟对象会连同常规邮件和短信一起记录通知消息。
