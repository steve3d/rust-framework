# 预导入（Prelude）

- [简介](#introduction)
- [预导入包含的内容](#what-the-prelude-includes)
- [导入其他模块](#importing-everything-else)
- [测试专用的预导入](#the-testing-prelude)

<a name="introduction"></a>
## 简介

应用中的大多数文件都会用到同一批常用的 Laravel 类型：请求（Request）、响应（Response）、重定向（Redirect）、路由器（Router）以及视图（View）。你可以直接在文件顶部导入 Laravel 的 `prelude`，而无需逐一手动导入：

```rust
use laravel::prelude::*;

#[laravel::input]
pub struct Rename {
    name: Option<String>,
}

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let name = request.parse::<Rename>()?.name.or_abort(422)?;

    // ...

    Ok(Redirect::back())
}
```

本文档中的大多数示例都默认已包含此导入。

<a name="what-the-prelude-includes"></a>
## 预导入包含的内容

`prelude` 包含了大多数请求处理器和路由文件都会用到的类型：

- `Request`、`Response`、`Redirect`、`Json`、`Query` 和 `StatusCode`
- 用于定义路由的 `Router` 和 `Params`
- `Session`、`Inject` 和 `Application`
- 用于[已验证输入](validation.md#validation-quickstart)的 `Valid`，以及用于获取[当前登录用户](authentication.md#retrieving-the-logged-in-user)的 `Authenticated`
- 用于生成[路由 URL](urls.md#urls-for-routes)和[路由重定向](responses.md#redirecting-to-routes)的 `route!` 与 `redirect!` 宏
- 用于[视图](views.md)的 `view` 函数和 `data!` 宏
- 用于[模型字段枚举](models.md#enum-columns)和[表单字段](validation.md#enum-and-id-fields)自定义枚举及单字段结构体的 `Enum` 与 `Newtype` 派生宏

此外，它还为常用类型扩展了以下方法：

- 为 `Result` 提供的 `context` 和 `with_context`，用于[添加错误上下文](errors.md#adding-context)
- 为 `Option` 提供的 `or_abort`
- 用于[权限授权](authorization.md#checking-abilities)的 `can` 和 `authorize`
- 用于[功能开关](feature-flags.md#checking-features)的 `features`
- 用于[数据库验证规则](validation.md#database-records)的 `Rule::unique` 和 `Rule::exists`
- 如 `snake` 等[字符串辅助方法](strings.md)，以及如 `is_past` 等[日期辅助方法](time.md)
- 如 `5.minutes()` 等时间跨度（Span）方法
- 为响应提供的 `with_cookie` 和 `without_cookie`
- 为模型列表提供的 `load` 以及为模型关联提供的 `with`，用于[预加载（Eager Loading）](model-relationships.md#eager-loading)

这些方法均通过 trait 实现，因此仅在导入了 `prelude` 的文件中可用。如果编译器提示 `or_abort` 等方法不存在，请检查该文件的导入语句。

<a name="importing-everything-else"></a>
## 导入其他模块

其他所有类型都需要从各自所属的模块中导入，例如 `laravel::foundation::ServiceProvider` 或 `laravel::view::View`。本文档每个章节的第一个示例都会展示完整的导入路径，随后的示例则默认沿用这些导入。

`prelude` 刻意排除了 Laravel 的 `Result` 和 `Error` 类型，以免覆盖 Rust 标准库自带的同名类型。因此需要像上面示例中的处理器那样，显式写作 `laravel::Result` 和 `laravel::Error`。

<a name="the-testing-prelude"></a>
## 测试专用的预导入

在编写测试时，请改用测试专用的 `prelude`。它不仅包含常规 `prelude` 的所有内容，还提供了测试应用所需的各类工具：

- `get`、`post` 等请求方法，用于向应用发送 HTTP 请求
- `command`，用于运行控制台命令
- `assert_database_has` 及其他数据库断言方法
- `json!` 宏，用于构建 JSON 请求体和编写断言

只需这一条导入语句，测试代码就能直接发送请求并验证应用持久化的数据：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn messages_can_be_posted(app: Application) {
    app.post("/messages")
        .json(json!({ "body": "Hello!" }))
        .await
        .assert_redirect();

    app.assert_database_has("messages", json!({ "body": "Hello!" })).await;
}
```

当你准备亲自编写测试时，可以参阅[测试指南](testing.md)，其中详细介绍了测试客户端的各项功能——从模拟用户登录、校验数据库，到模拟 HTTP 请求以及时间旅行（Time Travel）。
