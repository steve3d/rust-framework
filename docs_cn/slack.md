# Slack

- [简介](#introduction)
- [配置 Slack 应用](#setting-up-a-slack-app)
- [路由通知](#routing-notifications)
    - [发送到你自己的工作区](#posting-to-your-own-workspace)
    - [发送到用户的工作区](#posting-to-your-users-workspaces)
- [编写消息](#writing-messages)
    - [文本与转义](#text-and-escaping)
    - [区块（Blocks）](#blocks)
    - [消息选项](#message-options)
    - [Slack 的限制](#slacks-limits)
- [按钮与菜单](#buttons-and-menus)
    - [接收交互请求](#receiving-interactions)
    - [编写交互动作](#writing-actions)
    - [菜单](#menus)
    - [回复用户](#replying-to-the-user)
- [测试](#testing)

<a name="introduction"></a>
## 简介

许多团队已经在 Slack 中监控部署、付款和运维告警，使其成为投递通知的天然场所。Laravel 可以将[通知](notifications.md)作为 [Block Kit](https://docs.slack.dev/block-kit) 消息发送到 Slack，包含区块、字段、图片以及可直接触发应用代码的交互式按钮（例如从付款告警中直接退款发票）。

例如，假设你的应用有一个 `Team` 模型。下面这个通知会在团队的站点部署完成时提醒他们：

```rust
use laravel::notification;
use laravel::slack::{self, Button, Message, Section};

pub struct Deployed {
    pub site: String,
    pub commit: String,
    pub url: String,
}

#[notification]
impl Deployed {
    fn slack(&self, _team: &Team) -> Message {
        Message::new(format!("{} was deployed", self.site))
            .header("Deployment finished")
            .section(Section::new(slack::markdown!(
                "Deployed `{}` to *{}*.",
                self.commit,
                self.site,
            )))
            .actions([Button::link("View deployment", &self.url).primary()])
    }
}
```

一旦你[配置好了 Slack 应用](#setting-up-a-slack-app)并为团队提供了 [Slack 路由](#routing-notifications)，即可通过 `notification::to(&team).send(deployed)` 发送它。

<a name="setting-up-a-slack-app"></a>
## 配置 Slack 应用

在发送 Slack 消息之前，请先创建一个 Slack 应用。该应用就是发布消息的机器人，其令牌保存在 `SLACK_BOT_TOKEN` 中。要向你自己的工作区发送消息（例如团队告警）：

1. 打开 [Your Apps](https://api.slack.com/apps)，选择 **Create New App**，然后选择 **From scratch**。为应用命名并选择你的工作区。
2. 打开 **OAuth & Permissions**。在 **Bot Token Scopes** 下添加 `chat:write`。
3. 选择 **Install to Workspace**，然后点击 **Allow**。
4. 将以 `xoxb-` 开头的 **Bot User OAuth Token** 复制到 `SLACK_BOT_TOKEN`。
5. 在每个要发布消息的频道中输入 `/invite @YourApp`，邀请该应用加入频道。

要在无需邀请的情况下向任意公开频道发布消息，请同时添加 `chat:write.public` 权限范围。私有频道始终需要邀请。

当你的消息包含按钮或菜单时，还需配置 `SLACK_SIGNING_SECRET` 以[接收交互请求](#receiving-interactions)。专门向客户工作区发布消息的应用会按工作区存储令牌，而不设置 `SLACK_BOT_TOKEN`；这些配置请参阅[发送到用户的工作区](#posting-to-your-users-workspaces)。

<a name="routing-notifications"></a>
## 路由通知

可通知对象实现 `ReceivesSlack` 以指定其 Slack 消息的投递目标。

<a name="posting-to-your-own-workspace"></a>
### 发送到你自己的工作区

假设你的团队表有一个可空的 `slack_channel_id` 列：

```rust
use laravel::notification::ReceivesSlack;
use laravel::slack::Route;

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        self.slack_channel_id.as_deref().map(Route::channel)
    }
}
```

当 `slack_route` 返回 `None` 时（例如尚未选择频道的团队），该可通知对象不会收到 Slack 消息。

`Route::channel` 接收频道 ID（如 `C0123ABCDEF`）或频道名称（如 `#ops`）。请优先使用 ID，因为即使有人重命名了频道它依然有效。你可以在 Slack 频道详情底部找到频道 ID。传入用户 ID（如 `U0123ABCDEF`）则会向该用户与你应用的私信发送消息（前提是在 Slack 应用设置的 **App Home** 下启用了 **Messages Tab**）。

如果你不需要动态选择频道或管理机器人令牌，可以使用 `Route::webhook` 将通知路由到 Slack [传入 Webhook（incoming webhook）](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks)。这非常适合让客户在通知设置中粘贴 Webhook URL，或在不配置 `SLACK_BOT_TOKEN` 的情况下发送内部告警：

```rust
use laravel::notification::ReceivesSlack;
use laravel::slack::Route;

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        self.slack_webhook_url.as_deref().map(Route::webhook)
    }
}
```

每个传入 Webhook 都绑定到在 Slack 中创建它时选择的特定频道，因此 Laravel 会将每条消息直接发布到该频道。与机器人令牌不同，传入 Webhook 无法向任意频道发布消息，也无法自定义发送者的用户名和图标。

<a name="posting-to-your-users-workspaces"></a>
### 发送到用户的工作区

需要通知客户的平台（例如在每个团队的频道中发送部署消息）需要将你的应用安装到每个客户的工作区中。每位客户通过 Slack 的 OAuth 流程添加你的应用，从而为你的应用提供其工作区的机器人令牌。

<a name="distributing-your-app"></a>
#### 分发你的应用

1. 在应用设置中，打开 **OAuth & Permissions**。在 **Redirect URLs** 下添加回调 URL，例如 `https://example.com/slack/callback`。它必须使用 HTTPS。
2. 添加应用所需的机器人令牌权限范围，例如 `chat:write` 和 `incoming-webhook`。使用 `incoming-webhook` 时，添加应用的人会在 Slack 的授权页面上选择一个频道。
3. 打开 **Manage Distribution** 并激活公开分发（public distribution）。这样其他工作区无需在 Slack Marketplace 上架即可添加你的应用。
4. 从 **Basic Information** 复制 **Client ID** 和 **Client Secret**，并将它们添加到 `.env` 文件中：

```ini
SLACK_CLIENT_ID=1234567890.1234567890
SLACK_CLIENT_SECRET=your-client-secret
```

Laravel 会将这两个值读取到 `slack` 配置中，因此 `slack::authorize_url` 和 `slack::install` 会自动使用它们。

<a name="adding-the-app-to-a-workspace"></a>
#### 将应用添加到工作区

需要两个处理函数来添加应用：一个将客户发送到 Slack，另一个接收 Slack 的回调。第一个处理函数在 Session 会话中保存一个随机 `state`，第二个处理函数校验它，以防其他站点将自己的工作区连接到你客户的团队。

假设每个用户都有一个 `team_id` 列，且你的 `Team` 模型定义了一个可空的 `slack_channel_id` 列以及一个[加密的](encryption.md#encrypting-model-columns) `slack_bot_token: Option<Encrypted<String>>` 列。`slack::authorize_url` 会使用你的 Client ID、请求的权限范围和 `state` 构建 Slack 授权页面 URL。客户批准应用后，`slack::install` 会用 Slack 发回的授权码交换该工作区的机器人令牌以及客户选择的频道，回调处理函数随后将两者保存到团队模型中：

```rust
use laravel::auth::Authenticated;
use laravel::model::update;
use laravel::prelude::*;
use laravel::slack;

pub async fn connect(session: Session) -> laravel::Result<Redirect> {
    let state = laravel::str::random(40);

    session.put("slack_state", &state);

    Ok(Redirect::to(slack::authorize_url(
        &state,
        ["chat:write", "incoming-webhook"],
    )?))
}

#[laravel::query]
pub struct Callback {
    code: String,
    state: String,
}

pub async fn callback(
    user: Authenticated<User>,
    session: Session,
    Query(Callback { code, state: sent }): Query<Callback>,
) -> laravel::Result<Redirect> {
    let state = session.pull::<String>("slack_state");
    laravel::abort_unless(state.as_deref() == Some(sent.as_str()), 403)?;

    let installation = slack::install(&code).await?;

    let mut team = Team::find_or_fail(user.team_id).await?;

    update!(team {
        slack_channel_id: installation.webhook.map(|webhook| webhook.channel_id),
        slack_bot_token: installation.bot_token,
    })
    .await?;

    Ok(Redirect::to("/settings/notifications"))
}
```

当客户取消授权时，Slack 会带着 `error` 查询参数而非 `code` 返回，此时回调会响应 `400`。

在 `routes::web` 中为已认证用户注册这两个处理函数，使 Session 会话中间件处于激活状态。假设处理函数位于 `http::handlers::slack_app`：

```rust
use laravel::auth::Authenticate;

pub fn routes(route: &mut Router) {
    route.middleware(Authenticate).group(|route| {
        route.get("/slack/connect", slack_app::connect);
        route.get("/slack/callback", slack_app::callback);
    });
}
```

然后在团队的设置页面上提供一个链接到第一个路由的 **Add to Slack** 按钮：

```html
<a href="/slack/connect">Add to Slack</a>
```

<a name="routing-to-an-installation"></a>
#### 路由到已安装的工作区

团队连接工作区后，请更新你的 `ReceivesSlack` 实现，使用该团队自己的机器人令牌而非全局 `SLACK_BOT_TOKEN` 来认证每条通知。由于 `slack_bot_token` 是 `Encrypted<String>` 列，Laravel 会在加载模型时自动解密它，因此你可以将其直接传给 `.token(...)`：

```rust
use laravel::notification::ReceivesSlack;
use laravel::slack::Route;

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        Some(
            Route::channel(self.slack_channel_id.as_deref()?)
                .token(self.slack_bot_token.as_ref()?.as_str()),
        )
    }
}
```

团队之后往往希望将消息发送到另一个频道（例如他们在你的设置页面上选择的频道）。请改为将那个频道的 ID 存储在 `slack_channel_id` 中，并提示团队使用 `/invite @YourApp` 邀请你的应用加入该频道。如果应用拥有 `chat:write.public` 权限范围，公开频道则无需邀请。

<a name="writing-messages"></a>
## 编写消息

通知的 `slack` 方法返回一个使用回退文本（fallback text）初始化的 `slack::Message`。Slack 会在桌面和移动端通知中显示这段文本，并将其提供给屏幕阅读器而不是区块，因此请使其与区块内容保持一致：

```rust
use laravel::slack::Message;

let message = Message::new("Invoice #42 was paid by Taylor");
```

<a name="text-and-escaping"></a>
### 文本与转义

Slack 会将 `&`、`<` 和 `>` 解析为标记语法。例如，`<!channel>` 会通知整个频道，而 `<https://example.com|click>` 是一个链接。Laravel 会转义你传给消息的每个字符串中的这些字符，因此即使客户将自己的名字设为 `<!channel>` 也无法通知整个频道。Slack 的其他格式（如 `*bold*`、`_italic_` 和 `` `code` ``）在字符串中仍然有效。

要发送提及、链接和日期，请构建 `slack::Markdown`，Laravel 会原样发送它：

| 函数 | 返回值 |
| --- | --- |
| `slack::markdown!("*{}* paid", name)` | 类似 `format!` 的格式化 Markdown，除非参数本身是 `Markdown`，否则会自动转义插值参数 |
| `slack::mention(user_id)` | 通知用户的提及，例如 `<@U0123ABCDEF>` |
| `slack::link(url, label)` | 带有已转义标签的链接 |
| `slack::date(timestamp)` | 每位读者都会按自己所在时区看到的日期和时间 |
| `Markdown::raw(markup)` | 你自己编写的原始标记，例如 `<!here>` |

结合 `markdown!` 使用它们：

```rust
use laravel::slack;

let text = slack::markdown!(
    "{} deployed {} at {}",
    slack::mention("U0123ABCDEF"),
    slack::link("https://forge.test", "forge.test"),
    slack::date(laravel::now()),
);
```

切勿将用户输入的内容传给 `Markdown::raw`。

<a name="blocks"></a>
### 区块（Blocks）

![一条包含金额和套餐字段以及“View invoice”和“Billing”按钮的发票已支付 Slack 消息](images/slack-invoice-paid.webp)

在 `Message` 上链式调用区块方法，即可从上到下按顺序堆叠 [Block Kit 元素](https://docs.slack.dev/reference/block-kit/block-elements)：

```rust
use laravel::slack::{Button, Image, Message, Section};

let message = Message::new("Invoice #42 was paid")
    .header("Invoice paid")
    .section(
        Section::new("Taylor paid invoice *#42*.")
            .field("Amount", "$1,200")
            .field("Plan", "Pro")
            .accessory(Image::new("https://example.com/avatars/taylor.png", "Taylor")),
    )
    .divider()
    .image("https://example.com/charts/revenue.png", "Revenue this month")
    .actions([
        Button::link("View invoice", "https://example.com/invoices/42").primary(),
        Button::link("Billing", "https://example.com/billing"),
    ])
    .context(["Sent by Example"]);
```

| 方法 | 添加内容 |
| --- | --- |
| `header(text)` | 大号、加粗的纯文本 |
| `section(section)` | `Section`，或其文本 |
| `divider()` | 区块之间的分隔线 |
| `image(url, alt_text)` | 图片 |
| `actions(elements)` | 并排排列的按钮和菜单 |
| `context(elements)` | 小号文本和图片 |
| `block(block)` | 任意区块，包括用于没有专用构建器的区块（如 `rich_text`）的 `serde_json::Value` |

`Section` 可以包含 Markdown 文本、最多十个两列字段以及单个附属元素（按钮、菜单或图片）。`actions` 和 `context` 接受同构元素的数组，或者在混合元素类型时接受元组（例如 `.context((Image::new(avatar_url, "Taylor"), "Deployed by Taylor"))`）。

使用 `Button::link(label, url)` 打开 URL，使用 `Button::action(label, action)` 触发[交互动作](#writing-actions)。链式调用 `.primary()` 生成绿色按钮，`.danger()` 生成红色按钮，`.confirm("Refund $1,200?")` 要求在触发动作前进行确认。

> [!NOTE]
> 要在设计时检查消息布局，可以打印 `message.builder_url()`，它会打开预加载了你区块的 Slack Block Kit Builder。

<a name="message-options"></a>
### 消息选项

除了区块之外，`Message` 还支持话题回复（threading）和链接预览选项：调用 `thread(ts)` 在现有话题中回复，调用 `reply_broadcast()` 将回复同时发送到频道，调用 `unfurl_links(false)` 或 `unfurl_media(false)` 禁用自动预览。

要使用其他名称或图标发布消息（例如带火箭图标的“Deploy bot”），请调用 `username(name)`、`icon_emoji(":rocket:")` 或 `icon_url(url)`。这些选项需要 `chat:write.customize` 权限范围，且 Webhook 会忽略它们：

```rust
use laravel::slack::Message;

Message::new("Deploy finished.")
    .thread(&self.thread_ts)
    .unfurl_links(false)
    .username("Deploy bot")
    .icon_emoji(":rocket:")
```

<a name="slacks-limits"></a>
### Slack 的限制

Slack 会拒绝超出其 Block Kit 限制的消息，例如每条消息最多 50 个区块、区块文本最多 3,000 个字符以及按钮标签最多 75 个字符。Laravel 会在发送任何内容之前根据这些限制检查每条消息，因此超出限制的消息会在你的测试中失败，而不会等到生产环境才暴露。

当 Slack 因其他原因拒绝消息时，发送操作会以 Slack 的错误（如 `channel_not_found` 或 `not_in_channel`）失败。

<a name="buttons-and-menus"></a>
## 按钮与菜单

有些消息需要用户响应，例如带有 **Refund** 按钮的付款告警，或带有优先级设置菜单的故障通知。当有人点击按钮或从菜单中选择一项时，Slack 会向你的应用发送请求。Laravel 会验证该请求是否由 Slack 签名，然后运行按钮对应的动作，该动作可以更新原消息或向点击者回复消息。

<a name="receiving-interactions"></a>
### 接收交互请求

仅当你的 Slack 消息包含交互式动作按钮（`Button::action`）或菜单时，才需要配置交互端点。如果你只发送单向通知或链接按钮（`Button::link`），可以跳过此设置。

1. 在 `routes::api` 中为 `slack::interactions` 添加路由（该路由组默认跳过 CSRF 保护）：

    ```rust
    use laravel::slack;

    pub fn routes(route: &mut Router) {
        route.post("/slack/interactions", slack::interactions);
    }
    ```

2. 在应用设置中，打开 **Interactivity & Shortcuts** 并开启 **Interactivity**。将 **Request URL** 设为该路由的 URL，例如 `https://example.com/api/slack/interactions`。如果启用了 **Socket Mode**，请先在 **Settings** 中关闭它，因为 `slack::interactions` 通过 HTTP 接收请求。
3. 从 **Basic Information** 复制 **Signing Secret** 到 `SLACK_SIGNING_SECRET`。

Slack 期望在三秒内收到响应，因此 `slack::interactions` 会将每个动作加入队列并立即响应。请[运行队列工作进程](queues.md#running-the-worker)，或在开发环境中设置 `QUEUE_CONNECTION=sync` 以便在请求期间同步执行动作。

<a name="writing-actions"></a>
### 编写交互动作

交互动作是一个可序列化的结构体，其 `impl` 块上带有 `#[slack::action]` 并定义了异步 `handle` 方法。只要动作所在的模块在 `src/lib.rs` 中声明，Laravel 就会自动发现它们，因此你可以直接将动作定义在渲染按钮的通知旁边（例如在 `src/notifications/` 中），或在应用增长时将它们分组到专用的 `src/slack/` 模块中。

例如，假设你的用户表有可空的 `slack_id` 和 `is_admin` 列，且发票表有可空的 `refunded_at` 列。下面这个动作会在管理员点击按钮时对发票进行退款：

```rust
use laravel::model::update;
use laravel::slack::{self, Interaction};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct Refund {
    pub invoice_id: i64,
}

#[slack::action]
impl Refund {
    async fn handle(self, interaction: &Interaction) -> laravel::Result<()> {
        let user = User::first_where(User::slack_id.eq(interaction.user_id())).await?;

        let Some(user) = user else {
            return interaction.reply("Connect your Slack account to refund invoices.").await;
        };

        if !user.is_admin {
            return interaction.reply("Only admins can refund invoices.").await;
        }

        let mut invoice = Invoice::find_or_fail(self.invoice_id).await?;

        update!(invoice { refunded_at: laravel::now() }).await?;

        let message = slack::markdown!(
            "Invoice #{} refunded by {}",
            self.invoice_id,
            slack::mention(interaction.user_id()),
        );

        interaction.update(message).await
    }
}
```

将动作放入按钮中，Slack 会在每次点击时将其传回：

```rust
use laravel::slack::Button;

Button::action("Refund", Refund { invoice_id: 42 }).danger().confirm("Refund $1,200?")
```

`handle` 接收 `self`，并可选择接收 `&Interaction`、`Inject<T>` 服务和 `Section<T>` 配置节。它返回 `()` 或 `laravel::Result<()>`。

消息中存储了动作的字段，因此请尽量只保存 ID 并在 `handle` 中加载其余数据。由于 Slack 会签名每个请求，没有人可以篡改字段内容，但任何能看到该消息的人都可以点击按钮。请务必像上面的 `Refund` 一样，在 `handle` 中检查点击者是否有权执行该动作。

由于动作作为[队列任务](queues.md)运行，`#[slack::action]` 接受与 [`#[job]`](queues.md#job-options) 相同的选项，例如 `queue`、`tries` 和稳定的 `name`：

```rust
#[slack::action(name = "refund", queue = "slack", tries = 3)]
impl Refund {
    async fn handle(self, interaction: &Interaction) -> laravel::Result<()> {
        // ...
    }
}
```

> [!NOTE]
> 要填充用户的 `slack_id`，大多数应用要么使用 Slack 的 [`users.lookupByEmail`](https://docs.slack.dev/reference/methods/users.lookupByEmail) Web API 方法（需要 `users:read.email` 机器人权限范围）按邮箱查找并缓存在用户上，要么在用户通过 OAuth 连接 Slack 账号时保存它。

<a name="menus"></a>
### 菜单

你可以在 `actions` 块中添加交互式菜单，或使用 `Section::accessory` 将菜单附在区块文本旁边。

`Select` 会显示一个包含最多 100 个自定义选项的下拉菜单，这些选项绑定到同一类型的动作，并在选中时分发所选选项的动作。例如，假设你的应用定义了一个带有 `incident_id` 和 `Level` 枚举的 `SetPriority` 动作：

```rust
use laravel::slack::{Message, Select};

let priority = Select::new("Set priority")
    .option("Low", SetPriority { incident_id: 7, level: Level::Low })
    .option("High", SetPriority { incident_id: 7, level: Level::High });

Message::new("Incident #7 opened").actions([priority])
```

如果你想使用紧凑的“⋯”按钮而不是完整的下拉菜单，请使用最多包含五个选项的 `Overflow`。它非常适合与 `Section::accessory` 搭配用于次要操作：

```rust
use laravel::slack::{Overflow, Section};

let menu = Overflow::new()
    .option(
        "Acknowledge",
        ManageIncident { incident_id: 7, action: IncidentAction::Acknowledge },
    )
    .option("Close", ManageIncident { incident_id: 7, action: IncidentAction::Close });

Section::new("Incident *#7*: API latency spike").accessory(menu)
```

要让用户从工作区成员中选择，请将 `UsersSelect` 与要分发的动作一起使用：

```rust
use laravel::slack::{Message, UsersSelect};

Message::new("Incident #7 opened").actions([
    UsersSelect::new("Assign to...", AssignIncident { incident_id: 7 }),
])
```

在动作的 `handle` 方法内，调用 `interaction.selected_user()` 读取所选用户的 Slack ID：

```rust
if let Some(slack_user_id) = interaction.selected_user() {
    // Assign the incident...
}
```

类似地，`ConversationsSelect` 允许用户从工作区中选择 Slack 频道或会话，并在 `handle` 内通过 `interaction.selected_conversation()` 返回所选会话 ID：

```rust
use laravel::slack::{ConversationsSelect, Message};

Message::new("Incident #7 opened").actions([
    ConversationsSelect::new("Forward to channel...", ForwardIncident { incident_id: 7 }),
])
```

<a name="replying-to-the-user"></a>
### 回复用户

`Interaction` 通过 Slack 在每次交互载荷中附带的响应 URL 进行回复，因此不需要机器人令牌。

要发送仅对点击按钮或菜单的用户可见的临时消息，请调用 `reply`：

```rust
interaction.reply("Only admins can refund invoices.").await?;
```

要替换包含按钮或菜单的原消息，请调用 `update`。`reply` 和 `update` 都接受纯文本、`slack::Markdown` 或带有区块的完整 `slack::Message`：

```rust
use laravel::slack::{Message, Section};

interaction
    .update(
        Message::new("Invoice #42 refunded")
            .section(Section::new("Invoice *#42* has been refunded.")),
    )
    .await?;
```

要完全移除原消息，请调用 `delete`：

```rust
interaction.delete().await?;
```

Slack 允许在 30 分钟内对每次交互最多回复五次；超过该窗口后，请改用常规通知发送。

<a name="testing"></a>
## 测试

在测试中，你可以验证 Slack 通知是否按预期内容发送，而无需实际向真实工作区发消息。[通知模拟](notifications.md#testing)会连同其他通道一起记录 Slack 消息，`message::<Slack>()` 则返回构建好的消息：

```rust
use laravel::model::create;
use laravel::notification::{self, Slack};
use laravel::testing::prelude::*;

#[laravel::test]
async fn deploying_notifies_the_team(app: Application) -> laravel::Result<()> {
    let team = create!(Team { name: "Forge", slack_channel_id: "C0123ABCDEF" }).await?;

    let notifications = notification::fake();

    app.post(format!("/teams/{}/deployments", team.id)).await.assert_ok();

    notifications.assert_sent_to_where::<Deployed>(&team, |sent| {
        sent.message::<Slack>().is_some_and(|message| message.text().contains("was deployed"))
    });

    Ok(())
}
```

超出 [Slack 限制](#slacks-limits)的消息会导致测试失败，就像真实发送时会失败一样。要检查 Slack 收到的 JSON，请改为模拟 [HTTP 客户端](http-client.md#testing)，并读取发送到 `slack.com/api/chat.postMessage` 的请求体。
