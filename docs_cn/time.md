# 日期与时间

- [简介](#introduction)
- [当前时间](#the-current-time)
    - [时区](#timezones)
- [格式化日期](#formatting-dates)
    - [视图中的日期](#dates-in-views)
- [日期运算](#date-arithmetic)
    - [比较日期](#comparing-dates)
    - [计算时间间隔](#the-time-between-dates)
- [时间跨度](#lengths-of-time)
- [解析日期](#parsing-dates)
- [存储与序列化日期](#storing-and-serializing-dates)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Web 应用无时无刻不在与日期和时间戳打交道——从展示文章发布时间到让邀请链接和试用期过期。Laravel 将 [Jiff](https://docs.rs/jiff) 日期时间库重导出为 `laravel::time`，因此你无需额外引入依赖。Jiff 能够妥善处理时区转换、夏令时切换以及符合日历规律的日期运算（例如 1 月 31 日加上一个月会正确落到 2 月底）。

绝大多数业务代码都会用到以下三种类型：

| 类型 | 用途 |
| --- | --- |
| `ZonedDateTime` | 附带时区的时刻，用于格式化展示和日历运算（`laravel::now()` 返回该类型）。 |
| `Timestamp` | 与时区无关的瞬时时间戳，非常适合数据库存储与大小比较。 |
| `civil::Date` | 不含具体时刻的日历日期，例如生日。 |

`laravel::time` 中的 `Dates` trait 为上述三种类型都扩展了 `is_past`、`plus`、`minus`、`diff_in_days` 和 `format` 等便捷方法，且该 trait 已包含在[预导入（prelude）](prelude.md)中。

<a name="the-current-time"></a>
## 当前时间

`laravel::now()` 会以 UTC 时区的 `ZonedDateTime` 返回当前时间。你可以在应用中的任何位置调用它，例如处理器或队列任务中：

```rust
let now = laravel::now();

now.year();          // 2026
now.date();          // 2026-10-05
now.weekday();       // Monday
```

请始终使用 `laravel::now()` 获取当前时间，而不要调用 Jiff 的 `ZonedDateTime::now()` 或标准库的 `SystemTime::now()`，这样你的[测试](#testing)才能自由拨动时钟。若只需不含时刻的今日日期，请调用 `laravel::time::today()`，它会返回 UTC 下的 `civil::Date`。

<a name="timezones"></a>
### 时区

Laravel 没有全局应用时区设置。它的时钟、测试中的时间旅行以及[定时任务](scheduling.md#timezones)均使用 UTC。请在计算和存储日期时始终保持 UTC，仅在向用户展示本地时间时调用 `in_tz` 进行转换：

```rust
let chicago = laravel::now().in_tz("America/Chicago")?;
```

Jiff 内置了 IANA 时区数据库，因此即使服务器本身没有安装时区数据，`America/Chicago` 这类时区名称也能正常工作。

<a name="formatting-dates"></a>
## 格式化日期

若要展示日期，可使用 `strftime` 的 `%` 指令调用 `format`：

```rust
use laravel::time::Dates;

let now = laravel::now();

now.format("%B %-d, %Y");        // October 5, 2026
now.format("%b %-d, %H:%M");     // Oct 5, 14:30
now.format("%A, %-I:%M %p");     // Monday, 2:30 PM
now.format("%Y-%m-%d");          // 2026-10-05
```

Jiff 文档列出了[所有可用指令](https://docs.rs/jiff/latest/jiff/fmt/strtime/)。传入无效格式时 `format` 会 panic，因此请为自己编写的格式字符串补充测试覆盖。`Timestamp` 默认按 UTC 格式化，若要向用户展示本地时间，请先调用 `in_tz` 转换。

<a name="dates-in-views"></a>
### 视图中的日期

在[模板](templates.md)中，`date` 过滤器支持使用相同的指令格式化日期，而 `for_humans` 过滤器会生成与 Rust 中 [`for_humans`](#the-time-between-dates) 一致的相对时间字符串。不传格式参数时，`date` 默认按 `October 5, 2026` 格式渲染。除非传入 `tz` 参数，否则日期均以 UTC 显示：

```html
<time datetime="{{ post.created_at }}">{{ post.created_at|date }}</time>   {# October 5, 2026 #}
{{ post.created_at|date("%b %-d, %H:%M") }}                               {# Oct 5, 14:30 #}
{{ post.created_at|date(tz="America/Chicago") }}                          {# October 5, 2026 #}
{{ post.created_at|for_humans }}                                           {# 3 minutes ago #}
```

<a name="date-arithmetic"></a>
## 日期运算

若要计算一周后或三天前的日期，可以传入时间跨度调用 `plus` 或 `minus`。这两个方法都会返回新的日期，而保持原日期不变。同样被 prelude 导入的 `ToSpan` trait 允许你从整数直接构造任意单位的时间跨度：

```rust
use laravel::time::{Dates, ToSpan};

let now = laravel::now();

now.plus(1.week());
now.minus(3.days());
now.plus(2.hours().minutes(30));
now.plus(1.month());   // 1 月 31 日加上 1 个月是 2 月 28 日
```

按天、周和月进行的运算会遵循日期自身的时区，因此跨越夏令时切换点加一天仍会保持相同的当天时刻。如果时间跨度来自用户输入，请改用 Jiff 的 `checked_add` 和 `checked_sub`，当计算结果超出 -9999 至 9999 年范围时它们会返回错误，而不是触发 panic。

若要将日期对齐到某个周期的起点或终点（例如统计今日下单量），可以使用以下 Jiff 方法，它们均返回 `Result`：

```rust
use laravel::time::Unit;

now.start_of_day()?;
now.end_of_day()?;
now.first_of_month()?;
now.last_of_month()?;
now.round(Unit::Minute)?;
```

<a name="comparing-dates"></a>
### 比较日期

要判断某个日期是否已过，请使用 `is_past`；判断尚未到来，则使用 `is_future`。两者均与 `laravel::now()` 进行比较。下面这个处理器会在用户 30 天试用期结束后将其重定向到账单页面：

```rust
use laravel::prelude::*;

pub async fn show(user: Authenticated<User>) -> laravel::Result<Response> {
    if user.created_at.plus(30.days()).is_past() {
        return Ok(Redirect::to("/billing").into_response());
    }

    Ok(view("dashboard", data! { name => &user.name }).into_response())
}
```

其他常用判断方法还有 `is_today`、`is_tomorrow`、`is_yesterday`、`is_weekend` 和 `is_weekday`。它们对 `ZonedDateTime` 使用其自身时区，对 `Timestamp` 则使用 UTC。刚过 UTC 午夜时，芝加哥仍处于“昨天”，因此判断用户所在地区的“今天”前请先转换时区：

```rust
user.created_at.in_tz("America/Chicago")?.is_today();
```

比较两个日期的大小或相等，可以直接使用 `<` 和 `==` 等运算符，或者使用 `is_same_day` 与 `is_between`（`is_between` 包含两端边界）：

```rust
let starts_at = laravel::now();
let ends_at = starts_at.plus(7.days());

if invoice.paid_at < invoice.due_at {
    // 在截止日期前已付款...
}

if event.starts_at.is_same_day(&event.ends_at) {
    // 单日活动...
}

if laravel::now().is_between(&starts_at, &ends_at) {
    // 促销活动正在进行中...
}
```

<a name="the-time-between-dates"></a>
### 计算时间间隔

若要显示试用期还剩多少整天，可以使用 `diff_in_days`。`diff_in_hours`、`diff_in_minutes` 和 `diff_in_seconds` 则分别计算其他时间单位的差值。当另一个日期更早时，结果为负数：

```rust
let trial_ends_at = user.created_at.plus(30.days());

let days_left = laravel::now().timestamp().diff_in_days(&trial_ends_at);
```

若需要跨多个单位拆分时间跨度（例如 2 小时 30 分钟），请使用 Jiff 的 `until` 和 `since`。如果想指定跨度中的最大单位，可以传入 `(Unit, &date)` 元组：

```rust
use laravel::time::Unit;

let elapsed = finished_at.since(&started_at)?;

elapsed.get_hours();    // 2
elapsed.get_minutes();  // 30

let remaining = laravel::now().until((Unit::Day, &deadline))?;

remaining.get_days();   // 4
remaining.get_hours();  // 6
```

`for_humans` 可将日期格式化为人类可读的相对时间字符串：

```rust
user.created_at.for_humans();                   // 3 minutes ago
user.created_at.plus(30.days()).for_humans();   // in 4 weeks
laravel::time::today().for_humans();            // today
```

在表格或动态信息流中，可以使用 `compact_for_humans` 缩短单位名称，同时保留 `ago` 或 `in`：

```rust
user.created_at.compact_for_humans();   // 3m ago
```

<a name="lengths-of-time"></a>
## 时间跨度

每当 Laravel API 接收一个时长参数时（例如缓存 TTL 或队列任务延迟），都可以直接传入像 `10.minutes()` 这样的时间跨度。例如，下面将用户总数缓存十分钟：

```rust
use laravel::cache;
use laravel::time::ToSpan;

let count = User::query().count().await?;

cache::put("users:count", count, 10.minutes()).await?;
```

队列任务延迟和临时 URL 过期时间也支持传入明确的目标日期，例如 `laravel::now().end_of_day()?`。

当 Laravel 存储或暴露配置中的时长（例如 Session 有效期）时，使用的是 `ExactDuration`。你可以直接将它与时间跨度进行比较（如 `lifetime > 1.hour()`），并且它能自动解引用为 `std::time::Duration` 以便传给标准库或第三方 API。在[配置](configuration.md)中赋值时，只需在 `src/app.rs` 里对时间跨度调用 `.into()`：

```rust
Application::configure()
    .with_config(|config, _| {
        config.session.lifetime = 2.hours().into();
    })
```

<a name="parsing-dates"></a>
## 解析日期

当日期以字符串形式来自表单、API 或文件时，只需结合目标类型调用 `parse`：

```rust
use laravel::time::{Timestamp, ZonedDateTime, civil};

let timestamp: Timestamp = "2026-10-05T19:30:00Z".parse()?;
let zoned: ZonedDateTime = "2026-10-05T14:30:00-05:00[America/Chicago]".parse()?;
let date: civil::Date = "2026-10-05".parse()?;
```

若要从独立的日历分量构造日期（例如安排在芝加哥时间下午 2:30 的会议），请从 `civil::date` 开始构建：

```rust
let meeting = civil::date(2026, 10, 5).at(14, 30, 0, 0).in_tz("America/Chicago")?;
```

请求[输入](requests.md#retrieving-input)支持直接反序列化为这些类型。在[已验证表单](validation.md#calendar-dates)中，`civil::Date` 字段会校验日历日期，而 `Timestamp` 字段则会校验[带 UTC 偏移的时间戳](validation.md#date-times)。如需自定义日期格式，可对 `String` 字段应用 [`date_format`](validation.md#date-formats) 规则，再通过 `civil::Date::strptime("%d/%m/%Y", &input)?` 解析。

<a name="storing-and-serializing-dates"></a>
## 存储与序列化日期

请将文章的 `created_at` 等瞬时时间存储为 `Timestamp`，仅在需要按用户本地时区格式化显示时再转为 `ZonedDateTime`。`Timestamp` 对应 [`timestamps()`](schema.md#column-types) 和 `soft_deletes()` 创建的列，而 `civil::Date` 对应 `date` 列：

```rust
use laravel::db;
use laravel::time::{Timestamp, civil::Date};

#[derive(db::FromRow)]
pub struct Post {
    pub title: String,
    pub published_on: Option<Date>,
    pub created_at: Timestamp,
}

let recent: Vec<Post> = db::table("posts")
    .filter(db::col("created_at").gt(laravel::now().minus(7.days()).timestamp()))
    .get()
    .await?;
```

默认情况下，Laravel 以微秒精度（小数点后 6 位）存储时间戳，并在写入数据库前将传出值截断到该精度。你可以通过 `DB_TIME_PRECISION` 自定义此精度，详情请参阅数据库指南中的[时间精度](database.md#time-precision)一节。

Jiff 的这些类型均支持 Serde。`Timestamp` 会被序列化为 RFC 3339 文本（如 `"2026-10-05T19:30:00Z"`），因此可以顺畅地通过 JSON 和 [Inertia](inertia.md) 属性往返传递。若想了解各数据库引擎如何存储日期与时间戳，请参阅数据库指南中的[日期与时间戳](database.md#dates-and-timestamps)。

<a name="testing"></a>
## 测试

要测试依赖时间的逻辑（例如[比较日期](#comparing-dates)中的试用期判断），可以使用 `travel` 直接拨快应用的时钟，而无需真正等待：

```rust
use app::models::User;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_dashboard_redirects_to_billing_after_the_trial(
    app: Application,
) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor Otwell",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    app.travel(31.days());

    app.get("/dashboard").acting_as(&user).await.assert_redirect_to("/billing");

    Ok(())
}
```

更多时钟辅助方法以及如何在调用之间冻结时间，请参阅测试指南中的[时间旅行](testing.md#time-travel)。
