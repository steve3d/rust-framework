# 短信

- [简介](#introduction)
- [配置](#configuration)
    - [Telnyx](#telnyx)
    - [添加发件人](#adding-senders)
- [发送消息](#sending-messages)
    - [电话号码](#phone-numbers)
    - [队列化消息](#queueing-messages)
- [测试](#testing)

<a name="introduction"></a>
## 简介

短信能够触达未查看电子邮件的用户，因此非常适合用于登录验证码和紧急告警。`laravel::sms` 模块在生产环境中通过 [Telnyx](https://telnyx.com) 发送短信，在开发环境中则将短信写入日志。

当你想通过多个通道触达用户时（例如就同一张已支付发票同时发送电子邮件和短信），请改用发送[通知](notifications.md#sms-messages)。通知会使用本页中的配置发送短信。

<a name="configuration"></a>
## 配置

Laravel 从以下环境变量中读取 SMS 配置：

| 变量 | 设置项 | 默认值 |
| --- | --- | --- |
| `SMS_SENDER` | 默认发件人 | `log` |
| `SMS_FROM` | 消息发出的电话号码、短号或发件人 ID | 无 |
| `SMS_QUEUE_CONNECTION`, `SMS_QUEUE` | [队列化消息](#queueing-messages)发送到的队列连接和队列 | 默认队列连接和队列 |

默认情况下，Laravel 使用 `log` 发件人，因此在配置 Telnyx 之前，新建应用绝不会发送真实短信。它会在 `info` 级别记录每位收件人，并在 `debug` 级别记录消息正文。要在本地查看消息正文（例如开发期间的登录验证码），请提高 SMS 的日志级别：

```ini
LOG_LEVEL=info,laravel::sms=debug
```

<a name="telnyx"></a>
### Telnyx

在 Telnyx 门户中创建 API 密钥，然后选择 `telnyx` 发件人：

```ini
SMS_SENDER=telnyx
SMS_FROM=+15555550100
TELNYX_KEY=KEY0123
```

Telnyx 需要知道消息来自哪个号码，因此请设置 `SMS_FROM`、`TELNYX_MESSAGING_PROFILE_ID` 或同时设置两者。如果仅设置消息配置文件（messaging profile），Telnyx 会从该配置文件的号码池中挑选一个号码。

一旦 Telnyx 接受消息，`send` 就会返回，但运营商仍可能拒绝投递。例如，美国运营商可能会拦截未注册 10DLC 的号码发出的消息。这些失败可以在 Telnyx 门户的消息状态中查到，而不会作为 `send` 的错误返回。

<a name="adding-senders"></a>
### 添加发件人

如果你的应用需要第二个 Telnyx 账号或消息配置文件（例如将值班告警与客户消息分开），请在 `src/app.rs` 中注册一个命名发件人：

```rust
use laravel::config::sms::Telnyx;

Application::configure()
    .with_config(|config, env| {
        let key: String = env.get("TELNYX_ALERTS_KEY").unwrap_or_default();

        config.sms.add_sender(
            "alerts",
            Telnyx::new(key)
                .messaging_profile_id("40017f8e-49bd-4f6a-a7a2-9c1b5d7a2f61")
                .from("+15555550150"),
        );
    })
```

发件人的 `from` 号码会覆盖该发件人消息的 `SMS_FROM`，未设置时则回退到 `SMS_FROM`。[在消息本身上](#sending-messages)设置号码会同时覆盖这两者。

要通过 `alerts` 发件人发送，请使用 `sender` 指定它。它同时适用于 `send` 和 `queue`：

```rust
use laravel::sms;

sms::to("+15555550123").sender("alerts").send("The deploy finished.").await?;
```

<a name="sending-messages"></a>
## 发送消息

要发送短信，请将收件人号码传给 `sms::to`，并将正文传给 `send`。例如，假设你的应用有一个 `Order` [模型](models.md)，且 `users` 表有一个可空的 `phone` 列：

```rust
use laravel::prelude::*;
use laravel::sms;

pub async fn ship(Params(id): Params<i64>) -> laravel::Result<Redirect> {
    let order = Order::find_or_fail(id).await?;
    let customer = User::find_or_fail(order.user_id).await?;

    // Ship the order...

    if let Some(phone) = &customer.phone {
        sms::to(phone).send(format!("Order #{} has shipped.", order.id)).await?;
    }

    Ok(Redirect::back())
}
```

`send` 会等待服务商接受消息。要使用 `SMS_FROM` 之外的号码发送，请传入 `sms::Message`：

```rust
use laravel::sms::{self, Message};

sms::to("+15555550123")
    .send(Message::new("Your order shipped.").from("+15555550199"))
    .await?;
```

Laravel 会在调用 Telnyx 之前验证收件人和正文，因此无效号码或空消息会在调用 `send` 时立即失败。消息不会自动截断：Telnyx 会将长消息拆分为多个分段并按分段计费（GSM 文本最多 160 个字符，包含表情符号或非 GSM 字符时最多 70 个字符），因此请保持告警和验证码简短。

<a name="phone-numbers"></a>
### 电话号码

收件人电话号码必须采用带前导 `+` 和国家代码的 E.164 格式，例如 `+15555550123`。`sms::to` 接受 `&str`、`String` 或 `PhoneNumber`，并会自动去除空格、连字符、点号和括号等格式字符（因此 `+1 (555) 555-0123` 是有效的）。

没有国家代码的号码（例如 `555-0123`）无法通过验证，因为国内号码在不同国家间存在歧义，因此在收集用户电话号码时请以 E.164 格式存储。

<a name="queueing-messages"></a>
### 队列化消息

在请求期间同步发送短信会增加外部网络延迟，并使请求的成功与否依赖于 Telnyx 的可用性。改用调用 `queue` 通过[队列工作进程](queues.md#running-the-worker)投递消息，并在失败时自动重试。在 await 之前，你可以延迟投递或选择特定队列：

```rust
use laravel::sms;
use laravel::time::ToSpan;

sms::to("+15555550123")
    .queue("Your order shipped.")
    .delay(5.minutes())
    .on_queue("sms")
    .await?;
```

该任务会使用你的应用密钥加密保存消息，因此你可以安全地队列化登录验证码。与所有任务一样，它会等待当前[数据库事务](queues.md#database-transactions)提交，若事务回滚则会将其丢弃。重试不会向客户发送两次短信，因为每次尝试都会向 Telnyx 发送相同的幂等键。

<a name="testing"></a>
## 测试

你一定不希望测试套件向真实手机发短信。`sms::fake()` 会记录消息而不实际发送，并像真实发送一样检查每条消息，因此无效号码仍会导致测试失败：

```rust
use laravel::model::create;
use laravel::sms;
use laravel::testing::prelude::*;

#[laravel::test]
async fn customers_hear_when_their_order_ships(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
        phone: "+15555550123",
    })
    .await?;
    let order = create!(Order { user_id: user.id, total: 2500 }).await?;
    let sms = sms::fake();

    app.post(format!("/orders/{}/ship", order.id)).await.assert_redirect();

    sms.assert_sent_where(|message| {
        message.to() == "+15555550123" && message.text().contains("has shipped")
    });

    Ok(())
}
```

该模拟对象将 `send` 计为已发送（sent），将 `queue` 计为已入队（queued），并为两者都提供了断言方法：

| 方法 | 断言或返回内容 |
| --- | --- |
| `assert_sent_where(predicate)`, `assert_queued_where(predicate)` | 已发送或已入队的消息满足谓词 |
| `assert_sent_times(count)`, `assert_queued_times(count)` | 恰好发送或入队了 `count` 条消息 |
| `assert_nothing_sent()` | 未发送或入队过任何消息 |
| `sent()`, `queued()` | 按顺序返回每条已发送或已入队的消息 |

谓词接收消息对象，提供 `to()`、`from()` 和 `text()`。已入队的消息还提供 `connection()`、`queue()` 和 `delay()`，以便你检查其任务将去往何处：

```rust
sms.assert_queued_where(|message| message.queue() == "sms" && message.delay() == 5.minutes());
```
