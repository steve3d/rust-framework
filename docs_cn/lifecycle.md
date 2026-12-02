# 请求生命周期

- [简介](#introduction)
- [启动阶段](#starting-up)
    - [创建应用](#creating-the-application)
    - [引导启动](#booting)
- [处理请求](#handling-a-request)
    - [内核](#the-kernel)
    - [全局中间件与路由](#global-middleware-and-routing)
    - [路由执行](#the-route)
    - [发送响应](#sending-the-response)
- [启动代码应该写在哪里](#focus-on-service-providers)

<a name="introduction"></a>
## 简介

当你了解一个工具的底层工作原理时，使用起来就会更有底气。本指南将带你宏观了解一个 Laravel 应用的完整生命周期：它是如何启动的、请求在到达处理器之前经历了什么，以及响应是如何返回给浏览器的。在此过程中，你还会看到服务注册、中间件添加以及错误处理分别发生在哪个环节。如果某些术语对你来说比较陌生，不必担心——每个术语都链接到了对应的详细指南，入门时只需要先建立整体印象即可。

<a name="starting-up"></a>
## 启动阶段

<a name="creating-the-application"></a>
### 创建应用

你在 `src/app.rs` 中通过 `configure` 函数调用 `Application::configure()` 来描述应用配置。构建器（Builder）会收集你的服务提供者、路由、中间件和其他设置，但此时尚未真正运行。`src/main.rs` 中的 `main` 函数会在该构建器上调用 `run`：

```rust
use std::process::ExitCode;

fn main() -> ExitCode {
    app::configure().run()
}
```

测试代码则通过 `src/testing.rs` 中的 `app::testing::create` 来构建同一个应用。

无论是对外提供 HTTP 服务还是运行测试，Laravel 都会按以下顺序组装应用：

1. **配置加载。** Laravel 读取环境变量和 `.env` 文件。各个[服务提供者](packages.md#service-providers)先设置默认值，随后运行你的[配置文件](configuration.md#config-files)，因此你的配置会覆盖扩展包的默认设置。
2. **服务提供者注册。** 每个扩展包的服务提供者会注册其服务，并添加路由、中间件、命令行工具以及其他定义。
3. **应用自身注册。** Laravel 会自动发现你的 [`#[singleton]` 和 `#[bind]` 服务](container.md#service-functions)、事件监听器以及控制台命令。接着，你在 `src/app.rs` 中配置的 `with_services`、`with_routing`、`with_middleware` 等回调会在所有服务提供者之后运行。
4. **Laravel 校验结果。** 如果出现诸如环境变量无效、两个路由冲突，或为不存在的命令配置了定时任务等错误，应用会立即终止启动。

<a name="booting"></a>
### 引导启动

接下来应用进入引导（Booting）阶段。每个服务提供者的 `boot` 方法会依次执行，随后运行 `src/app.rs` 中的 `booted` 回调。应用在服务第一个请求或执行第一条命令之前只会引导一次，此后的所有请求和命令都会共享其中的[服务](container.md#services-are-shared)。如果某个引导钩子返回错误，应用会在处理任何请求之前停止启动。

引导阶段并不会立即构建你的服务。Laravel 会在某个地方首次请求该服务时（例如处理器中的 `Inject<T>` 参数）才构建它，并在之后共享该实例。

应用引导完成后，`run` 会启动 Web 服务，默认监听 `127.0.0.1:8000`。如果你在启动时指定了[控制台命令](console.md)（例如 `laravel route:list`），`run` 则会以相同的配置和服务直接运行该命令。

<a name="handling-a-request"></a>
## 处理请求

<a name="the-kernel"></a>
### 内核

每个请求都会首先进入 Laravel 的 HTTP 内核（Kernel）。对于服务器而言，内核就是你的整个应用：它接收一个请求并返回一个响应。除非请求来自[受信任的代理](middleware.md#trusting-proxies)，否则内核会剥离转发头（Forwarded Headers）。它还会为请求分配一个用于日志记录的[请求 ID](logging.md#request-ids)，并建立[上下文（Context）](context.md)，供 `laravel::config()` 和 `laravel::url::route` 等辅助函数读取。

<a name="global-middleware-and-routing"></a>
### 全局中间件与路由

接下来，请求会穿过全局[中间件](middleware.md)，这些中间件对每一个请求都会执行。它们负责拒绝应用不服务的 Host、响应 CORS 跨域请求，以及修剪表单输入字符串两端的空白。由于它们在路由匹配之前运行，[请求方法伪造](routing.md#form-method-spoofing)得以将 HTML 表单的 `POST` 请求转换为路由所期望的 `PUT` 或 `DELETE`。

随后路由器（Router）会查找与请求匹配的路由。如果没有任何路由匹配，Laravel 会尝试从 `public/` 目录提供对应的静态文件；如果也没有匹配的文件，则交由兜底路由（Fallback Route）处理，或者直接返回 `404` 响应。

<a name="the-route"></a>
### 路由执行

匹配到的路由会先执行其关联的中间件，然后再执行处理器：

1. **路由文件所属的中间件组。** 位于 `src/routes/web.rs` 的路由会执行 `web` [中间件组](middleware.md#laravels-default-middleware)，负责解密 Cookie、启动 Session 会话并校验 CSRF 令牌。新应用还向 `web` 组添加了 `HandleInertiaRequests`，用于向 Inertia 页面共享数据。位于 `src/routes/api.rs` 的路由则运行 `api` 中间件组，默认不包含任何中间件，因此 API 路由不会启用 Session 或 Cookie。
2. **路由自身的中间件。** 即你单独[分配](middleware.md#assigning-middleware-to-routes)给该路由或其所属路由组的中间件，例如 `Authenticate`。
3. **处理器（Handler）。** 执行核心业务逻辑并返回一个响应。

<a name="sending-the-response"></a>
### 发送响应

响应会按相反顺序原路穿过路由的中间件，使每个中间件都有机会检查或修改它。如果处理器返回了错误或发生 panic，Laravel 会先将[错误渲染](errors.md)为响应，路由中间件看到的依然是一个常规的响应对象（例如 `404` 或 `500` 页面），与处理器正常返回时别无二致。

如果是中间件本身失败或发生 panic，内核同样会将其转换为错误响应。单个请求的失败绝不会拖垮整个服务器。最后，内核会记录该请求的状态码与耗时，并将响应发送出去。

<a name="focus-on-service-providers"></a>
## 启动代码应该写在哪里

扩展包通过服务提供者参与上述每一步——添加服务、路由、中间件和命令，并在应用引导时校验其配置。你的应用自身无需编写服务提供者，因为 `src/app.rs` 已经提供了相同的钩子（如 `with_services` 和 `booted`），且它们始终在所有扩展包的服务提供者之后运行。请将应用自己的启动代码放在那里。

如果你编写了一个希望发布并与社区分享的 Laravel Rust 扩展包，就需要通过服务提供者来设置默认配置、添加路由、中间件和命令，完成应用在 `src/app.rs` 中所做的一切。[扩展包开发指南](packages.md#service-providers)详细介绍了具体写法，并列出了各个构建器与 `src/app.rs` 之间的对应关系。
