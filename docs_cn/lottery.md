# 抽奖（Lottery）

- [简介](#introduction)
- [抽取](#drawing)
- [测试](#testing)

<a name="introduction"></a>
## 简介

有时你希望代码只在部分请求中运行，例如为 1/100 的请求记录额外的诊断日志，或向 1/20 的访客展示反馈调查问卷。`Lottery` 根据你指定的概率决定某个操作是否执行。Laravel 内部就使用抽奖来在每 100 次请求中触发 2 次过期 [Session 会话](session.md#the-database-session-table)清理。

<a name="drawing"></a>
## 抽取

使用 `Lottery::odds(wins, out_of)` 定义一个抽奖并调用 `draw()`，抽中时返回 `true`。你可以在应用中的任何地方抽取，例如在处理函数或中间件内部。例如，下面这个仪表盘处理函数在 1/20 的访问中显示调查问卷：

```rust
use laravel::inertia::{self, Page, props};
use laravel::lottery::Lottery;

pub async fn show(user: User) -> Page {
    let survey = Lottery::odds(1, 20).draw();

    inertia::render("Dashboard", props! { user, survey })
}
```

每次调用 `draw` 都是一次全新的抽取，因此同一用户在有些访问中会看到问卷，在另一些访问中则不会。当每位用户应该只抽取一次并保留其结果时（例如将新功能灰度发布给 1/10 的用户），请改在[功能开关](feature-flags.md#defining-features)内部进行抽取。Laravel 会为每位用户存储该开关的结果。

<a name="testing"></a>
## 测试

随机结果会导致测试不稳定，因此你可以在测试中决定每次抽取的结果。下面这个测试让每次抽取都中奖，从而使仪表盘总是询问反馈：

```rust
use laravel::lottery::Lottery;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_dashboard_asks_for_feedback(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    Lottery::always_win();

    app.get("/dashboard")
        .acting_as(&user)
        .await
        .assert_inertia()
        .equals("survey", true);

    Ok(())
}
```

以下函数会决定测试应用中的每一次抽取，包括 Session 会话清理抽取以及功能开关中的抽取：

```rust
// Every draw wins, whatever its odds...
Lottery::always_win();

// Every draw loses, whatever its odds...
Lottery::always_lose();

// The next draw wins, then one loses, then draws are random again...
Lottery::fix([true, false]);

// Draws are random again...
Lottery::determine_results_normally();
```

每个测试都运行在隔离的应用中，因此在一个测试中调用 `always_win` 绝不会影响并行运行的测试中的抽取。

`Lottery::fix` 会按照应用中抽取发生的顺序提供预设结果。在 HTTP 测试中，Session 会话中间件会在处理函数运行前为清理抽取一次，而 [`ShareFeatures`](feature-flags.md#sharing-features-with-pages) 等中间件也可能会抽取。要可靠地控制处理函数中的抽取，请使用 `always_win` 或 `always_lose`，或者使用 [`feature::fake`](feature-flags.md#testing) 固定特定的功能开关。
