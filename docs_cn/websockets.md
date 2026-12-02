# WebSockets

- [简介](#introduction)
    - [Pusher 协议](#the-pusher-protocol)
- [安装](#installation)
- [配置](#configuration)
    - [应用凭据](#application-credentials)
    - [服务器地址](#server-address)
    - [TLS](#tls)
    - [允许的来源](#allowed-origins)
    - [连接超时与限制](#connection-timeouts-and-limits)
    - [客户端事件](#client-events)
    - [速率限制](#rate-limiting)
    - [服务多个应用](#serving-multiple-applications)
- [运行服务器](#running-the-server)
    - [调试](#debugging)
- [生产环境](#production)

<a name="introduction"></a>
## 简介

Laravel 内置了 Reverb，这是一个本地 WebSocket 服务器，让你无需运行外部服务即可在本地机器上结合[广播](broadcasting.md)和 Laravel Echo 开发实时功能。

例如，在构建订单追踪页面时，你可以将 Reverb 与应用一起启动，从处理函数中分发 `OrderShipped` 事件，并观察更新通过本地 WebSocket 连接实时到达浏览器。

该服务器用于本地开发。部署到生产环境时，请将凭据切换到 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Reverb。要了解如何广播事件、授权私有频道和在线状态频道以及在浏览器中使用 Echo 订阅，请参阅[广播指南](broadcasting.md)。

<a name="the-pusher-protocol"></a>
### Pusher 协议

Reverb 实现了 Pusher 协议，而非裸 WebSocket 线路格式。因此，你无需自行构建消息分帧、重连处理或频道路由。Laravel Echo、`pusher-js` 以及任何其他兼容 Pusher 的客户端库都可以无需自定义适配器直接连接到 Reverb，并且只需更新环境变量即可从本地的 `reverb:start` 迁移到 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Reverb。

该协议不是直接在单个套接字之间传递消息，而是围绕命名频道和客户端事件组织连接：

- **公共频道**：让任何已连接的客户端无需授权即可订阅并接收广播事件，例如部署通知或实时比分。
- **私有频道**（`private-*`）：将用户专属更新（例如订单状态变更）限制为仅限已授权的订阅者接收。在 Laravel 中，你可以在 `src/routes/channels.rs` 中通过一个返回 `true` 或 `false` 的回调来[授权私有频道](broadcasting.md#authorizing-subscriptions)。
- **在线状态频道**（`presence-*`）：在私有频道的基础上，跟踪当前有哪些用户正在订阅。Reverb 会向每位新订阅者发送当前成员列表，并在成员加入或离开时通知其他订阅者。你可以在 `src/routes/channels.rs` 中通过返回成员详情来[授权在线状态频道](broadcasting.md#authorizing-subscriptions)，并使用 Echo 的 [`useEchoPresence`](broadcasting.md#public-and-presence-channels) hook 跟踪在线人员。
- **缓存频道**（`cache-*`、`private-cache-*` 和 `presence-cache-*`）：记住发布到该频道的最新事件，并在新客户端订阅时立即重放它。
- **客户端事件**（`client-*`）：让已订阅的浏览器能够通过 Reverb 直接向私有频道或在线状态频道上的其他订阅者发送消息（例如“正在输入”指示器），而无需向你的应用发送 HTTP 请求。使用 Echo 的 [`whisper`](broadcasting.md#client-events) 辅助方法发送和接收它们。

Reverb 不需要访问你的数据库或 Session 会话。当浏览器订阅私有频道或在线状态频道时，Echo 会向你的应用发送 `POST /broadcasting/auth` 请求，Laravel 会使用 `REVERB_APP_SECRET` 对授权进行签名，以便 Reverb 直接验证。你的应用也使用相同的 secret 来签名向 Reverb 发布广播事件的 HTTP 请求。

<a name="installation"></a>
## 安装

本地 Reverb 服务器通过可选的 `reverb` Cargo 特性启用；该特性默认关闭，因此不运行它的应用不会编译其依赖。请在 `Cargo.toml` 中为 `laravel-rust` 已启用的特性添加 `reverb`：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "redis", "sqs", "reverb"] }
```

启用 `reverb` 特性会在你的应用中注册 `reverb:start` 控制台命令。你仅在本地运行 `reverb:start` 时才需要此特性。向 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Reverb 发布广播无需启用它。

<a name="configuration"></a>
## 配置

Reverb 从 `.env` 文件中的环境变量读取其服务器地址和应用设置。对于大多数本地环境，你只需设置应用凭据，其余保持默认值即可。

<a name="application-credentials"></a>
### 应用凭据

在浏览器或应用能够与 Reverb 通信之前，双方需要匹配的应用凭据来验证 WebSocket 连接和已签名的广播请求。请将 `REVERB_APP_ID`、`REVERB_APP_KEY` 和 `REVERB_APP_SECRET` 添加到 `.env` 文件中：

```ini
REVERB_APP_ID=my-app-id
REVERB_APP_KEY=my-app-key
REVERB_APP_SECRET=my-app-secret
```

`reverb:start` 读取与 `reverb` [广播连接](broadcasting.md#configuration)相同的三个变量，因此你的应用和本地 Reverb 服务器无需重复配置凭据即可保持同步。启动服务器前请先设置好这三个值，否则 `reverb:start` 会报错退出。

请将 `REVERB_APP_SECRET` 保留在服务器端。浏览器仅需要 `REVERB_APP_KEY`，`.env` 文件会将其作为 `VITE_REVERB_APP_KEY` 暴露给 Vite。要了解如何启用 `BROADCAST_CONNECTION=reverb` 并在浏览器中配置 Echo，请参阅[广播指南](broadcasting.md#installing-echo)。

<a name="server-address"></a>
### 服务器地址

默认情况下，Reverb 监听 `0.0.0.0` 和端口 `8080`，以便在所有网络接口上接收连接。如果机器上的 `8080` 端口已被占用，或者你只想绑定到回环地址，请在 `.env` 文件中设置 `REVERB_SERVER_HOST` 和 `REVERB_SERVER_PORT`。

请将 `REVERB_SERVER_HOST` 和 `REVERB_SERVER_PORT` 与 `REVERB_HOST` 和 `REVERB_PORT` 区分开来。`REVERB_SERVER_HOST` 和 `REVERB_SERVER_PORT` 告诉 `reverb:start` 绑定到哪个地址，而 `REVERB_HOST` 和 `REVERB_PORT` 告诉你的应用和浏览器连接到哪里。例如，Reverb 可以监听 `0.0.0.0:8080`，而你的应用和浏览器连接到 `localhost:8080`：

```ini
REVERB_SERVER_HOST=0.0.0.0
REVERB_SERVER_PORT=8080

REVERB_HOST=localhost
REVERB_PORT=8080
```

当你的本地环境需要时，还可以在 `.env` 中配置两个可选的服务器设置：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `REVERB_SERVER_PATH` | 空 | 当反向代理将子路径转发给 Reverb 时，为每条 Reverb 路由加上路径前缀（如 `/reverb`）。 |
| `REVERB_MAX_REQUEST_SIZE` | `10000` | 设置 Reverb 接受的最大 HTTP API 请求体大小（字节）。更大的请求会收到 `413` 响应。 |

<a name="tls"></a>
### TLS

当你的本地应用通过 HTTPS 提供页面时，浏览器会阻止来自这些页面上的不安全 `ws://` 连接。你可以在 `.env` 文件中将 `REVERB_SERVER_TLS_CERT` 指向 PEM 证书文件，让 `reverb:start` 直接提供 `wss://` 和 `https://` 服务。

应用的 `reverb` 广播器信任操作系统的证书存储，因此由本地受信任的证书颁发机构签名的证书对浏览器和你的应用都适用。例如，你可以使用 [mkcert](https://github.com/FiloSottile/mkcert) 安装本地证书颁发机构并在应用根目录生成 `localhost` 证书：

```shell
mkcert -install
mkcert localhost
```

`mkcert localhost` 会生成 `localhost.pem` 和 `localhost-key.pem`。在 `.env` 中将 `REVERB_SERVER_TLS_CERT` 和 `REVERB_SERVER_TLS_KEY` 指向这些文件，将 `REVERB_HOST` 设为证书覆盖的主机名，并将 `REVERB_SCHEME` 设为 `https`：

```ini
REVERB_SERVER_TLS_CERT=localhost.pem
REVERB_SERVER_TLS_KEY=localhost-key.pem

REVERB_HOST=localhost
REVERB_SCHEME=https
```

设置 `REVERB_SCHEME=https` 后，Echo 会通过 `wss://` 连接，你的应用也会通过 `https://` 发布广播。设置 `REVERB_SERVER_TLS_CERT` 时，`reverb:start` 在其端口上仅接受 TLS 连接，并在启动时打印 `Reverb running at wss://…`。

相对路径会相对于应用的根目录解析，且证书文件可以在服务器证书之后包含中间证书。仅当私钥位于单独的文件中时才需要设置 `REVERB_SERVER_TLS_KEY`。未设置 `REVERB_SERVER_TLS_KEY` 时，`reverb:start` 会从证书文件中读取私钥。如果证书文件中没有私钥，`reverb:start` 会退出并提示你设置 `REVERB_SERVER_TLS_KEY`。

<a name="allowed-origins"></a>
### 允许的来源

默认情况下，Reverb 接受来自任何来源（`*`）的 WebSocket 连接。如果你想在本地开发时模拟更严格的来源规则，请将 `REVERB_APP_ALLOWED_ORIGINS` 设置为逗号分隔的主机名列表：

```ini
REVERB_APP_ALLOWED_ORIGINS=localhost,*.myapp.test
```

Reverb 会将每一项与浏览器 `Origin` 请求头中的主机名进行比较，因此请列出主机名而不是带协议方案或端口的完整 URL。`*` 通配符匹配主机名中的任意字符序列。例如，`*.myapp.test` 允许 `http://app.myapp.test:5173`，而会拒绝 `https://myapp.test` 以及没有 `Origin` 请求头的连接。

<a name="connection-timeouts-and-limits"></a>
### 连接超时与限制

Reverb 会检查空闲连接是否仍然存活，并为每个应用限制消息大小和订阅数量。默认值适用于大多数本地开发，你可以在 `.env` 中覆盖其中任意一项：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `REVERB_APP_PING_INTERVAL` | `60` | 连接在保持静默多少秒后 Reverb 会向其发送 ping。如果连接再次静默相同时间，Reverb 会关闭它。 |
| `REVERB_APP_ACTIVITY_TIMEOUT` | `30` | 浏览器在未收到 Reverb 消息多少秒后发送 ping。 |
| `REVERB_APP_MAX_MESSAGE_SIZE` | `10000` | 浏览器可发送的最大 WebSocket 消息大小（字节）。 |
| `REVERB_APP_MAX_CONNECTIONS` | 无限制 | 应用允许的同时打开的最大 WebSocket 连接数。 |
| `REVERB_APP_MAX_CHANNELS_PER_CONNECTION` | `1000` | 单个浏览器连接同时可订阅的最大频道数。 |

<a name="client-events"></a>
### 客户端事件

当浏览器使用 Echo 的 `whisper` 方法发送[客户端事件](broadcasting.md#client-events)（如“正在输入”指示器）时，Reverb 会将这些 `client-` 事件直接中继给频道上的其他订阅者。`REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM` 变量控制哪些连接可以发送它们：

- `members`（默认）：仅允许已订阅该频道的连接发送客户端事件。在在线状态频道上，Reverb 会附加发送者的在线 `user_id`，使浏览器无法冒充其他成员。
- `all`：允许任何已打开的连接发送客户端事件，即使它未订阅该频道。
- `none`：禁用客户端事件，并对每条此类事件回复错误。

例如，要为本地应用关闭客户端事件，请在 `.env` 中将该变量设为 `none`：

```ini
REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM=none
```

<a name="rate-limiting"></a>
### 速率限制

Reverb 可以限制每个浏览器连接在时间窗口内可发送的消息数量。速率限制默认关闭，在测试前端如何处理被限流的连接时，可以在 `.env` 中开启它：

```ini
REVERB_APP_RATE_LIMITING_ENABLED=true
REVERB_APP_RATE_LIMIT_MAX_ATTEMPTS=60
REVERB_APP_RATE_LIMIT_DECAY_SECONDS=60
REVERB_APP_RATE_LIMIT_TERMINATE=false
```

每个时间窗口在连接发送第一条消息时开始，持续 `REVERB_APP_RATE_LIMIT_DECAY_SECONDS` 秒（默认 `60`）。在该窗口内，连接最多可发送 `REVERB_APP_RATE_LIMIT_MAX_ATTEMPTS` 条消息（默认 `60`）。当连接超出限制时，Reverb 默认会回复速率限制错误并保持连接打开。设置 `REVERB_APP_RATE_LIMIT_TERMINATE=true` 则改为直接关闭连接。

<a name="serving-multiple-applications"></a>
### 服务多个应用

环境变量用于配置单个应用，这已涵盖大多数项目。当你在本地机器上同时开发两个应用（例如店面前端和管理后台）时，只要在 `src/config/reverb.rs` [配置文件](configuration.md#config-files)中注册第二个应用，一个本地 Reverb 服务器就可以同时为两者提供服务。

从 `Reverb::from_env(env)` 开始以保留主应用的环境设置，使用 `App::new` 构建每个额外应用，调整所需字段，然后将其推入 `reverb.apps`：

```rust
// src/config/reverb.rs
use laravel::config::reverb::{App, ClientEvents, Reverb};
use laravel::config::{self, Env};

#[config::section]
fn reverb(env: &Env) -> Reverb {
    let mut reverb = Reverb::from_env(env);

    let mut admin = App::new(
        env.require::<String>("ADMIN_REVERB_APP_ID"),
        env.require::<String>("ADMIN_REVERB_APP_KEY"),
        env.require::<String>("ADMIN_REVERB_APP_SECRET"),
    );

    admin.allowed_origins = vec!["admin.myapp.test".into()];
    admin.client_events = ClientEvents::None;

    reverb.apps.push(admin);

    reverb
}
```

在 `src/config/mod.rs` 中声明 `mod reverb;`，以便应用加载该文件。

<a name="running-the-server"></a>
## 运行服务器

启用 `reverb` 特性并在 `.env` 中设置好凭据后，使用 `reverb:start` 命令启动本地 Reverb 服务器：

```shell
laravel reverb:start
```

Reverb 默认监听 `0.0.0.0:8080`，并在就绪时打印其 WebSocket URL。按 `Ctrl+C` 停止服务器。Reverb 会在退出前关闭所有已打开的连接。

如果你需要在单次运行时使用不同的主机或端口而不修改 `.env`，请传入 `--host` 或 `--port`：

```shell
laravel reverb:start --host=127.0.0.1 --port=9000
```

如果你的配置在路径前缀下提供 Reverb 服务，请传入 `--path` 在该次运行中覆盖 `REVERB_SERVER_PATH`：

```shell
laravel reverb:start --path=/reverb
```

由于 Laravel 默认通过队列投递广播事件，请在另一个终端中与 `laravel reverb:start` 并行运行你的 Web 服务器和[队列工作进程](queues.md#running-the-worker)。运行 [`laravel dev`](development.md#running-your-application-locally) 会同时启动 Web 服务器、队列工作进程和 Vite。

<a name="debugging"></a>
### 调试

默认情况下，Reverb 仅打印其启动地址。在排查丢失的事件或失败的订阅时，传入 `--debug` 可以实时观察服务器活动：

```shell
laravel reverb:start --debug
```

启用 `--debug` 后，Reverb 会打印连接的打开与关闭、频道的订阅与取消订阅、whisper 消息、已发布事件及其接收者数量以及协议错误。

<a name="production"></a>
## 生产环境

`reverb:start` 服务器仅用于本地开发。它在单个进程中运行，将所有连接和频道状态保存在内存中，无法跨多台服务器扩展。

在生产环境中，请使用 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Reverb，它会为你处理 TLS 和扩缩容。将生产环境的 `REVERB_APP_ID`、`REVERB_APP_KEY`、`REVERB_APP_SECRET`、`REVERB_HOST`、`REVERB_PORT` 和 `REVERB_SCHEME` 变量指向你的 Laravel Cloud Reverb 集群，你的应用即可直接向其发布广播，而无需运行 `reverb:start`。
