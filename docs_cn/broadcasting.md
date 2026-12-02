# 广播

- [简介](#introduction)
- [配置](#configuration)
- [广播事件](#broadcasting-events)
    - [频道](#channels)
    - [载荷](#the-payload)
    - [自定义广播](#custom-broadcasts)
- [授权订阅](#authorizing-subscriptions)
- [接收广播](#receiving-broadcasts)
    - [安装 Echo](#installing-echo)
    - [监听事件](#listening-for-events)
    - [公共频道与在线状态频道](#public-and-presence-channels)
    - [客户端事件](#client-events)
    - [连接状态](#connection-status)
- [分发选项](#dispatch-options)
- [一次性广播](#one-off-broadcasts)
- [队列与事务](#delivery-and-transactions)
- [测试](#testing)

<a name="introduction"></a>
## 简介

在许多现代 Web 应用中，WebSockets 驱动着实时更新的用户界面。当订单发货、部署完成或队友加入房间时，应用可以通过 WebSocket 连接将其[事件](events.md)广播到浏览器，而无需页面不断轮询服务器获取变更。

想象一下，客户在仓库打包发货期间一直打开着订单页面。当订单发货时，应用会分发一个 `OrderShipped` 事件，其监听器会发送包含追踪单号的邮件。借助广播功能，同一个事件也会到达客户的浏览器，使页面无需刷新即可显示追踪单号。

Laravel 会将广播事件发布到 [Reverb](https://reverb.laravel.com) 服务器，由其维护用户的 WebSocket 连接。每个事件都会发布到一个或多个命名频道，每个页面则使用 Laravel Echo 或 Inertia 的[实时 props（live props）](inertia.md#live-props)订阅所需的频道。任何人都可以订阅公共频道，而应用会对私有频道和在线状态频道（presence channel）的订阅进行授权，其中在线状态频道还会告知订阅者当前还有哪些其他用户正在订阅。

<a name="configuration"></a>
## 配置

`BROADCAST_CONNECTION` 环境变量控制 Laravel 如何发布广播：

| 连接 | 行为 |
| --- | --- |
| `reverb` | 将事件发布到 Reverb 服务器。 |
| `log` | 将每次广播的事件名称、频道和载荷写入日志而不实际发布。新建应用在本地开发时默认使用此项。 |
| `discard` | 丢弃所有广播且不记录日志。当 `BROADCAST_CONNECTION` 未设置或为空时选用。 |

要在本地机器上向浏览器广播事件，你需要运行一个 Reverb 服务器。针对本地开发，Laravel 在 `reverb` 特性背后内置了一个服务器。请在 `Cargo.toml` 中为 `laravel-rust` 已启用的特性列表添加 `reverb`：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "redis", "sqs", "reverb"] }
```

接下来，在 `.env` 文件中将 `BROADCAST_CONNECTION` 切换为 `reverb` 并设置凭据。本地 Reverb 服务器读取与 `reverb` 广播连接相同的 `REVERB_APP_ID`、`REVERB_APP_KEY` 和 `REVERB_APP_SECRET` 变量，因此下面这样的配置无需额外设置即可用于本地开发：

```ini
BROADCAST_CONNECTION=reverb
REVERB_APP_ID=my-app
REVERB_APP_KEY=my-key
REVERB_APP_SECRET=my-secret
REVERB_HOST=localhost
REVERB_PORT=8080
REVERB_SCHEME=http
```

请将 `REVERB_APP_SECRET` 保留在服务器端。浏览器只需要应用密钥（app key）。

使用 `reverb:start` 命令启动本地 Reverb 服务器：

```shell
laravel reverb:start
```

要了解更多关于配置和运行本地服务器的内容，请参阅 [WebSockets 指南](websockets.md)。在生产环境中，请使用 Laravel Cloud 托管的 [Reverb 服务器](https://laravel.com/cloud/docs/resources/websockets)，而不要运行 `reverb:start`。

Laravel 通过你的[队列](queues.md)投递广播。要在本地让事件到达浏览器，你的应用、[队列工作进程](queues.md#running-the-worker)以及 `laravel reverb:start` 都需要处于运行状态。由于 `laravel dev` 会同时启动应用、队列工作进程和 Vite，请在另一个终端中与 `laravel dev` 并行运行 `laravel reverb:start`。你可以使用 `BROADCAST_QUEUE_CONNECTION` 和 `BROADCAST_QUEUE` 指定专用的队列连接或队列名称，默认使用应用的默认队列连接和队列。如果某条广播需要不经过工作进程直接到达浏览器，你可以[立即发布它](#delivery-and-transactions)。

<a name="broadcasting-events"></a>
## 广播事件

通过在 `#[event(broadcast(..))]` 属性中列出频道，任何[事件](events.md#defining-events)都可以被广播。例如，下面这个 `OrderShipped` 事件会在该订单的私有频道上进行广播：

```rust
use laravel::event::Event;

#[derive(Event)]
#[event(broadcast(private = "orders.{order_id}"))]
pub struct OrderShipped {
    pub order_id: i64,
    pub tracking_number: String,
    pub(crate) internal_note: String,
}
```

像往常一样分发事件即可，例如在将订单标记为已发货的处理函数中：

```rust
use crate::events::OrderShipped;

OrderShipped {
    order_id: 42,
    tracking_number: "TRACK-123".into(),
    internal_note: "Packed by warehouse B".into(),
}
.dispatch()
.await?;
```

这会向 `private-orders.42` 频道发布一个 `OrderShipped` 事件，载荷中包含 `order_id` 和 `tracking_number`。为该事件注册的所有[监听器](events.md#defining-listeners)仍会照常运行。

<a name="channels"></a>
### 频道

使用 `public`、`private` 或 `presence` 选择每个频道的可见性，并可重复使用以在多个频道上广播。每个 `{field}` 占位符都会替换为事件上对应字段的值（包括私有字段）。[模型](models.md)字段会格式化为其路由键，以便你的[频道授权回调](#authorizing-subscriptions)能够重新绑定该模型：

```rust
use laravel::event::Event;

use crate::models::Order;

#[derive(Event)]
#[event(broadcast(
    name = "order.shipped",
    private = "orders.{order}",
    private = "users.{user_id}",
    public = "shipping",
))]
pub struct OrderShipped {
    pub order: Order,
    pub user_id: i64,
}
```

对于用户专属或订单专属的更新，请使用私有频道，因为任何人都可以订阅公共频道。

默认情况下，事件以其结构体名称（例如 `OrderShipped`）进行广播。你可以使用 `name` 选项覆盖它。在 Echo 中[监听事件](#listening-for-events)时，请在任何包含点号的自定义名称前加上前导点，例如 `'.order.shipped'`。

<a name="the-payload"></a>
### 载荷

Laravel 根据事件的 `pub` 字段构建广播载荷，并省略私有字段和 `pub(crate)` 字段。包含在载荷中的每个 `pub` 字段都必须实现 `Serialize`。你也可以使用属性重命名或排除单个 `pub` 字段：

```rust
use laravel::event::Event;

#[derive(Event)]
#[event(broadcast(private = "orders.{order_id}"))]
pub struct OrderShipped {
    pub order_id: i64,
    #[event(rename = "trackingNumber")]
    pub tracking_number: String,
    #[event(skip)]
    pub warehouse: String,
    pub(crate) internal_note: String,
}
```

在此示例中，`order_id` 和 `trackingNumber` 会发送到浏览器，而 `warehouse` 和 `internal_note` 会被省略。

频道上的每位订阅者都会收到相同的载荷，因此请仅包含所有已授权订阅者都有权查看的数据。

<a name="custom-broadcasts"></a>
### 自定义广播

当属性不够灵活时（例如需要自定义载荷结构，或只想在特定条件下广播），请使用 `#[event(broadcast)]` 标记事件并实现 `Broadcast` 特征（trait）。实现 `broadcast_on` 返回频道列表，并可选择性地实现 `broadcast_with` 指定载荷、`broadcast_as` 指定事件名称以及 `broadcast_when` 有条件地跳过广播：

```rust
use laravel::broadcast::{Broadcast, Channel};
use laravel::event::Event;
use serde_json::{Value, json};

#[derive(Event)]
#[event(broadcast)]
pub struct OrderUpdated {
    pub order_id: i64,
    pub status: String,
    notify: bool,
}

impl Broadcast for OrderUpdated {
    fn broadcast_on(&self) -> laravel::Result<Vec<Channel>> {
        Ok(vec![Channel::private(format!("orders.{}", self.order_id))?])
    }

    fn broadcast_with(&self) -> laravel::Result<Value> {
        Ok(json!({ "id": self.order_id, "status": self.status }))
    }

    fn broadcast_when(&self) -> bool {
        self.notify
    }
}
```

`broadcast_with` 必须返回一个 JSON 对象。当 `broadcast_when` 返回 `false` 时，Laravel 会跳过广播，但仍会运行该事件的监听器。要将更新后的值推送到 Inertia 的实时 props，请按照 [Inertia 指南](inertia.md#broadcast-new-values)中的说明实现 `broadcast_props`。

<a name="authorizing-subscriptions"></a>
## 授权订阅

在浏览器订阅私有频道或在线状态频道之前，Echo 会向你的应用发送一条授权请求，以验证当前用户是否有权监听。新建应用会在 `src/routes/channels.rs` 中注册频道，`src/app.rs` 会将其传给 `routing.channels`，从而在 `POST /broadcasting/auth` 上响应 Echo 的请求。每个频道将一个模式与一个授权回调配对，该回调接收与[处理函数](handlers.md)相同的参数，例如 `Authenticated<User>`、`Auth<User>`、`Inject<T>`、`Params` 和模型。

例如，假设你的应用有一个 `Order` [模型](models.md)，且每个用户都有一个 `team_id` 列。以下频道定义允许已登录用户订阅自己的订单以及所在团队的在线状态频道：

```rust
use laravel::broadcast::{Channels, Member};
use laravel::prelude::*;
use serde_json::json;

use crate::models::{Order, User};

pub fn routes(channel: &mut Channels) {
    channel.private("orders.{order}", order);
    channel.presence("teams.{team}", team);
}

async fn order(order: Order, user: Authenticated<User>) -> bool {
    order.user_id == user.id
}

async fn team(Params(team): Params<i64>, user: Authenticated<User>) -> laravel::Result<Option<Member>> {
    if user.team_id != team {
        return Ok(None);
    }

    Ok(Some(Member::new(
        user.id.to_string(),
        json!({ "id": user.id, "name": user.name }),
    )?))
}
```

提取 `Authenticated<User>` 会自动以 `403` 响应拒绝访客，而不会调用你的回调或重定向到登录页。如果频道需要改为检查可选的认证状态，请提取 `Auth<User>`。

私有频道回调返回 `true` 表示授权订阅，返回 `false` 表示拒绝。在线状态频道回调返回包含成员数据（对频道上的其他订阅者可见）的 `Some(Member)`，或返回 `None` 拒绝订阅。请仅包含频道上每位订阅者都可以查看的成员字段。

频道模式省略 `private-` 或 `presence-` 前缀，每个 `{parameter}` 匹配单个以点号分隔的段。浏览器无法订阅任何未注册的私有频道或在线状态频道。

回调会像处理函数一样绑定模型，按名称匹配每个[路由参数](models.md#route-model-binding)，因此 `order: Order` 会读取 `{order}`。与嵌套路由一样，`teams.{team}.orders.{order}` 会将订单限定在该团队的作用域内。如果找不到匹配行或参数解析失败，Laravel 会直接以 `403` 响应拒绝订阅，而不调用你的回调：

```rust
use laravel::broadcast::Channels;
use laravel::prelude::*;

use crate::models::{Order, Team, User};

pub fn routes(channel: &mut Channels) {
    channel.private("teams.{team}.orders.{order}", team_order);
}

async fn team_order(team: Team, order: Order, user: Authenticated<User>) -> bool {
    user.team_id == team.id && order.user_id == user.id
}
```

新建应用在 `src/routes/channels.rs` 中包含一个始终返回 `true` 的示例 `example-channel`；请将其替换为你自己的频道。

> [!WARNING]
> 注册频道本身并不要求身份认证。一个不检查用户而直接返回 `true` 的回调也会允许访客订阅。

<a name="receiving-broadcasts"></a>
## 接收广播

在浏览器中，[Laravel Echo](https://github.com/laravel/echo) 负责订阅频道并监听事件。Echo 提供了 React Hooks，可以与 Laravel 的 React 前端无缝集成。

如果页面只需在事件到达时重新加载或更新其 Inertia props，请使用[实时 props](inertia.md#live-props)，而无需手写 Echo 监听器。

<a name="installing-echo"></a>
### 安装 Echo

Reverb 使用 Pusher 协议，因此请将 Echo 的 React 包与 `laravel-echo` 和 `pusher-js` 一起安装：

```shell
npm install @laravel/echo-react laravel-echo pusher-js
```

Echo 从 Vite 的环境变量读取 Reverb 服务器的地址。应用的 `.env` 文件将这些值暴露给 Vite 以便浏览器连接（仅共享应用密钥，绝不暴露 secret）：

```ini
VITE_REVERB_APP_KEY="${REVERB_APP_KEY}"
VITE_REVERB_HOST="${REVERB_HOST}"
VITE_REVERB_PORT="${REVERB_PORT}"
VITE_REVERB_SCHEME="${REVERB_SCHEME}"
```

接下来，在 `resources/js/app.tsx` 顶部配置一次 Echo：

```js
import { configureEcho } from '@laravel/echo-react';

configureEcho({
    broadcaster: 'reverb',
    namespace: false,
});
```

默认情况下，Echo 会在事件名称前加上 `App.Events` 前缀，而 Laravel Rust 的事件不使用该前缀。设置 `namespace: false` 会禁用该前缀，使你可以按事件广播时的确切名称（例如 `'OrderShipped'`）进行监听。

最后，使用 `npm run build` 重新构建资源，或在本地开发期间运行 `laravel dev`。

<a name="listening-for-events"></a>
### 监听事件

在组件中调用 `useEcho`，传入频道名称、事件名称和回调函数。Echo 会自动对私有频道订阅进行授权，并在组件卸载时离开频道：

```js
import { useEcho } from '@laravel/echo-react';

export function OrderStatus({ order }) {
    useEcho(`orders.${order.id}`, 'OrderShipped', (event) => {
        console.log(event.tracking_number);
    });

    // ...
}
```

回调函数会收到事件的载荷。要在同一频道上监听多个事件，请传入事件名称数组：

```js
useEcho(`orders.${order.id}`, ['OrderShipped', 'OrderCancelled'], (event) => {
    console.log(event.order_id);
});
```

在 TypeScript 中，可以传入类型参数为事件载荷标注类型：

```ts
type OrderShippedPayload = {
    order_id: number;
    tracking_number: string;
};

useEcho<OrderShippedPayload>(`orders.${order.id}`, 'OrderShipped', (event) => {
    console.log(event.tracking_number);
});
```

`useEcho` 还返回辅助函数用于暂停监听、恢复监听或提前离开频道：

```js
const { stopListening, listen, leaveChannel } = useEcho(
    `orders.${order.id}`,
    'OrderShipped',
    (event) => {
        console.log(event.tracking_number);
    },
);

// Stop listening without leaving the channel...
stopListening();

// Start listening again...
listen();

// Leave the channel...
leaveChannel();
```

> [!WARNING]
> 即使设置了 `namespace: false`，Echo 仍会将事件名称内部的点号转换为反斜杠。请在任何包含点号的事件名称前加上前导点，例如 `'.order.shipped'` 或 `'.export.progress'`，使 Echo 按原样使用该名称。

<a name="public-and-presence-channels"></a>
### 公共频道与在线状态频道

`useEcho` 默认订阅私有频道。要订阅公共频道，请使用 `useEchoPublic`：

```js
import { useEchoPublic } from '@laravel/echo-react';

useEchoPublic('deploys', 'DeployFinished', (event) => {
    console.log(event.environment);
});
```

在线状态频道还会跟踪当前正在订阅的用户。使用 `useEchoPresence` 订阅，然后在频道上附加 `here`、`joining` 和 `leaving` 回调。`here` 接收当前已在频道中的成员列表，而 `joining` 和 `leaving` 在用户加入或离开时接收单个成员。每个成员对象都与频道授权回调返回的 `Member` 载荷一致：

```js
import { useEffect, useState } from 'react';
import { useEchoPresence } from '@laravel/echo-react';

export function TeamMembers({ team }) {
    const [members, setMembers] = useState([]);
    const { channel } = useEchoPresence(`teams.${team.id}`);

    useEffect(() => {
        channel()
            ?.here((members) => setMembers(members))
            .joining((member) => setMembers((members) => [...members, member]))
            .leaving((member) =>
                setMembers((members) =>
                    members.filter((other) => other.id !== member.id),
                ),
            );
    }, [channel]);

    return members.map((member) => <span key={member.id}>{member.name}</span>);
}
```

<a name="client-events"></a>
### 客户端事件

有时浏览器需要直接通知其他浏览器而不经过应用服务器，例如显示“正在输入”指示器。使用 `whisper` 通过 Reverb 发送客户端事件，并使用 `listenForWhisper` 接收它们。客户端事件适用于私有频道和在线状态频道：

```js
import { useEffect } from 'react';
import { useEchoPresence } from '@laravel/echo-react';

export function MessageBox({ team, user }) {
    const { channel } = useEchoPresence(`teams.${team.id}`);

    useEffect(() => {
        channel()?.listenForWhisper('typing', (event) => {
            console.log(`${event.name} is typing...`);
        });
    }, [channel]);

    const typing = () => channel()?.whisper('typing', { name: user.name });

    return <textarea onChange={typing} />;
}
```

<a name="connection-status"></a>
### 连接状态

要显示浏览器是否已连接到 Reverb，请调用 `useConnectionStatus`。它会返回 `connected`、`connecting`、`reconnecting`、`disconnected` 或 `failed`：

```js
import { useConnectionStatus } from '@laravel/echo-react';

export function ConnectionIndicator() {
    const status = useConnectionStatus();

    return <div>Connection: {status}</div>;
}
```

<a name="dispatch-options"></a>
## 分发选项

通常，触发操作的浏览器本身已经反映了更改，不需要再接收该广播。要排除当前用户的浏览器标签页，请使用 `broadcast::event` 分发事件并调用 `to_others`：

```rust
use laravel::broadcast;

use crate::events::OrderShipped;

broadcast::event(OrderShipped {
    order_id: 42,
    tracking_number: "TRACK-123".into(),
    internal_note: "Packed by warehouse B".into(),
})
.to_others()
.await?;
```

`to_others` 会从请求的 `X-Socket-ID` 请求头中读取套接字 ID，并仅排除该浏览器标签页，用户的其他已打开标签页仍会继续收到订阅消息。如果请求不包含套接字 ID，`to_others` 会向所有人广播。

要在每个 Inertia 请求（包括没有[实时 prop](inertia.md#live-props) 的页面）上自动发送 `X-Socket-ID` 请求头，请在 `resources/js/app.tsx` 中的 `configureEcho` 旁边注册一个套接字 ID 解析器：

```js
import { socketId } from '@inertiajs/react';
import { configureEcho, echo } from '@laravel/echo-react';

configureEcho({
    broadcaster: 'reverb',
    namespace: false,
});

socketId.resolveUsing(() => echo().socketId());
```

使用 `fetch` 发起请求时，请从 Echo 的 `useSocketId` hook 中读取套接字 ID，并将其放在 `X-Socket-ID` 请求头中传递。在请求之外（例如在队列任务内部），你可以直接使用 `except_socket("123.456")` 排除特定套接字。

`broadcast::event` 会像 `dispatch` 一样分发事件并运行其监听器，同时提供以下额外选项：

| 方法 | 效果 |
| --- | --- |
| `to_others()` | 排除发送当前请求的浏览器标签页。 |
| `except_socket(id)` | 排除指定的套接字 ID。 |
| `via(name)` | 通过指定的广播连接发布。 |
| `on_connection(name)`, `on_queue(name)` | 通过指定的队列连接或队列投递广播。 |

<a name="one-off-broadcasts"></a>
## 一次性广播

有些消息不需要专门定义一个事件结构体，例如长时运行导出任务的进度更新。你可以直接传入事件名称和载荷向频道发布消息。例如，导出报表的任务可以使用其 `export_id` 广播进度：

```rust
use laravel::broadcast;
use serde_json::json;

broadcast::private(format!("exports.{export_id}"))
    .send("export.progress", json!({ "percent": 75 }))
    .await?;
```

`broadcast::public`、`broadcast::private` 和 `broadcast::presence` 接收不带前缀的频道名称。`send` 会像广播事件一样通过队列投递，而 `send_now` 则会立即发布。两者都支持所有的[分发选项](#dispatch-options)。由于上面的事件名称包含点号，在 Echo 中监听时请加上前导点：`'.export.progress'`。

一次性广播不会分发应用事件，因此不会运行任何监听器。

<a name="delivery-and-transactions"></a>
## 队列与事务

分发广播事件会准备好频道和载荷，然后向队列推送一个任务来发布它们。如果 Reverb 暂时不可达，该任务会自动重试。如果 Reverb 拒绝广播（例如 `REVERB_APP_SECRET` 无效），任务会立即失败并附带 Reverb 的错误消息。在[数据库事务](events.md#database-transactions)内部，广播会等到事务提交后才发布，如果事务回滚则会将其丢弃，因此浏览器绝不会收到已回滚数据的更新。

要不经过队列直接发布，请在 `broadcast` 属性中添加 `immediately`。分发时会立即发布并直接返回任何 Reverb 错误。在事务内部，广播仍会等待提交，`db::transaction` 会将任何发布失败作为 `AfterCommitError` 返回：

```rust
use laravel::event::Event;

#[derive(Event)]
#[event(broadcast(public = "orders", immediately))]
pub struct OrderShipped {
    pub order_id: i64,
}
```

大多数应用都应将广播保留在队列上，以免 Reverb 中断导致传入请求失败。仅当更新必须不等待队列工作进程而立即到达浏览器时，才使用 `immediately`。

<a name="testing"></a>
## 测试

在测试中调用 `broadcast::fake()` 可将广播记录在内存中而不是实际发布。事件的监听器仍会正常运行：

```rust
use laravel::broadcast;
use laravel::testing::prelude::*;

use crate::events::OrderShipped;

#[laravel::test]
async fn shipping_an_order_broadcasts_it(_app: Application) -> laravel::Result<()> {
    let broadcasts = broadcast::fake();

    OrderShipped {
        order_id: 42,
        tracking_number: "TRACK-123".into(),
        internal_note: "Packed by warehouse B".into(),
    }
    .dispatch()
    .await?;

    broadcasts.assert_broadcasted_where::<OrderShipped>(|event| {
        event.channels == ["private-orders.42"]
            && event.payload["tracking_number"] == "TRACK-123"
            && event.payload.get("internal_note").is_none()
    });

    Ok(())
}
```

广播模拟还提供 `assert_broadcasted`、`assert_broadcasted_times`、`assert_not_broadcasted` 和 `assert_nothing_broadcasted`。要检查一次性广播，请按事件名称查找：

```rust
use serde_json::json;

let records = broadcasts.broadcast_named("export.progress");

assert_eq!(records[0].channels, ["private-exports.42"]);
assert_eq!(records[0].payload, json!({ "percent": 75 }));
```

[事件模拟](events.md#testing-events)会在不触发广播的情况下记录事件，因此在测试广播时请单独使用 `broadcast::fake()`。
