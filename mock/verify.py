"""Run the mock UI in Chromium. Set CHROME_PATH when Chrome is outside the standard search path."""

import asyncio
import os
from pathlib import Path
import shutil
import sys
from playwright.async_api import async_playwright

root = Path(__file__).resolve().parents[1]
desktop = (root / "electron.vite.config.ts").exists()
sizes = [320, 393, 768, 1024, 1366, 1540]
pages = ["dashboard", "daily", "notices", "chat", "mail", "calendar", "todos"]
settings = [
    "general",
    "daily",
    "notifications",
    "account",
    "messages",
    "sources",
    "llm",
    "research",
    "mail",
    "plugins",
    "about",
]
routes = ["page." + name for name in pages] + ["settings." + name for name in settings]
scenes = [
    "normal",
    "packed",
    "upcoming",
    "ongoing",
    "tomorrow",
    "done",
    "empty",
    "loading",
    "error",
    "partial",
    "long",
    "busy",
    "login",
    "expired",
    "setup",
]


async def run():
    async with async_playwright() as pw:
        chrome = (
            os.environ.get("CHROME_PATH")
            or shutil.which("chromium")
            or shutil.which("google-chrome")
        )
        if not chrome and Path("/opt/google/chrome/chrome").exists():
            chrome = "/opt/google/chrome/chrome"
        browser = await pw.chromium.launch(executable_path=chrome)
        path = (root / "mock/dist/index.html").as_uri()
        errors = []

        async def new_page(width):
            p = await browser.new_page(viewport={"width": width, "height": 864})
            p.set_default_timeout(7000)
            p.on("pageerror", lambda e: errors.append(str(e)[:250]))
            return p

        async def open_preview(p, route, state="normal", theme="light"):
            await p.goto("about:blank")
            await p.goto(
                path
                + "#size=auto&route="
                + route
                + "&state="
                + state
                + "&theme="
                + theme
            )
            frame = p.frames[1]
            await frame.locator(".campus-tabs").wait_for()
            await frame.wait_for_timeout(300)
            return frame

        p = await new_page(1200 if desktop else 393)
        f = await open_preview(p, "page.dashboard", "packed")
        assert await f.locator(".agenda-row").count() == 7
        assert await f.locator(".window-controls").count() == int(desktop)
        assert await f.locator(".dashboard-count").count() == 2
        assert not await f.get_by_text("126.50", exact=True).count()
        await f.get_by_role("button", name="显示余额").click()
        await f.get_by_text("126.50", exact=True).wait_for()
        await f.get_by_role("button", name="隐藏余额").click()
        assert not await f.get_by_text("126.50", exact=True).count()
        for w in sizes:
            await p.set_viewport_size({"width": w, "height": 912})
            await p.wait_for_timeout(100)
            geometry = await f.evaluate("""()=>{
                const h=document.querySelector('.dashboard-header').getBoundingClientRect()
                const rail=document.querySelector('.app-rail').getBoundingClientRect()
                const main=document.querySelector('.main-content')
                return [h.left,h.right-innerWidth,main.scrollWidth-main.clientWidth,innerHeight-rail.bottom]
            }""")
            assert all(abs(v) <= 1 for v in geometry[:3]) and 0 <= geometry[3] < 50, (
                w,
                geometry,
            )
        await p.set_viewport_size({"width": 1100, "height": 890})
        await f.get_by_role("button", name="编辑小组件", exact=True).click()
        handle = f.get_by_role("button", name="调整今日安排尺寸")
        assert not await f.locator(".widget-size-handle[title]").count()
        agenda = f.locator(".dashboard-agenda")
        await handle.click()
        box = f.locator(".size-sheet[open]")
        assert not await box.locator("input").count()
        assert await box.locator(".size-choices button").all_text_contents() == [
            "1 × 1", "2 × 1", "1 × 2", "2 × 2", "1 × 3", "2 × 3"
        ]
        await box.get_by_text("2 × 2", exact=True).click()
        await box.wait_for(state="hidden")
        await p.wait_for_timeout(400)
        full = await agenda.bounding_box()
        half = await f.locator(".dashboard-card").bounding_box()
        assert full["height"] >= 288 and full["width"] > 900, full
        assert await agenda.get_attribute("data-rows") == "2"
        assert await agenda.evaluate("""card => card.getBoundingClientRect().bottom -
            card.querySelector('.day-timeline').getBoundingClientRect().bottom <= 10""")

        async def check_grid():
            assert await f.locator(".dashboard-widget").evaluate_all("""items => items.every(card => {
                const content = card.querySelector('.widget-content')
                const rect = card.getBoundingClientRect()
                const inside = content.getBoundingClientRect()
                return inside.bottom <= rect.bottom + 1 && content.scrollWidth <= content.clientWidth + 1 &&
                    content.scrollHeight <= content.clientHeight + 1 &&
                    [...content.querySelectorAll('.agenda-row,.message-preview,.forecast-days, .dashboard-todo-list li')]
                        .every(row => row.getBoundingClientRect().bottom <= rect.bottom + 1 &&
                            row.scrollWidth <= row.clientWidth + 1)
            })""")
        await check_grid()

        async def drag_size(dx, dy):
            await handle.scroll_into_view_if_needed()
            await p.wait_for_timeout(350)
            target = await handle.bounding_box()
            x, y = target["x"] + target["width"] / 2, target["y"] + target["height"] / 2
            await p.mouse.move(x, y)
            await p.mouse.down()
            await p.mouse.move(x + dx * .2, y + dy * .2, steps=3)
            held = await agenda.bounding_box()
            assert held["width"] == full["width"] and held["height"] == full["height"], (held, full)
            await p.mouse.move(x + dx, y + dy, steps=6)
            preview = await agenda.bounding_box()
            assert half["width"] < preview["width"] < full["width"], preview
            await p.mouse.up()
            await p.wait_for_timeout(400)
            assert not await box.count()
            return await agenda.bounding_box()

        delta = half["width"] - full["width"]
        after = await drag_size(delta * .35, -30)
        assert after["width"] == full["width"] and after["height"] == full["height"], after
        after = await drag_size(delta * .65, -100)
        assert after["width"] == half["width"] and await agenda.get_attribute("data-rows") == "1", after
        await check_grid()
        undo = f.get_by_role("button", name="撤销上一步")
        await undo.click()
        assert await agenda.get_attribute("data-columns") == "2"
        await undo.click()
        assert await agenda.get_attribute("data-columns") == "2"
        assert await agenda.get_attribute("data-rows") == "2"
        card = f.locator(".dashboard-card")
        library = f.locator(".dashboard-library")
        grip = card.locator(".dashboard-drag-handle")
        await grip.evaluate("e => e.scrollIntoView({block:'center'})")
        await p.wait_for_timeout(350)
        start = await grip.bounding_box()
        x, y = start["x"] + start["width"] / 2, start["y"] + start["height"] / 2
        left, right = (await card.bounding_box())["x"], (await library.bounding_box())["x"]
        assert left < right
        for cancel in [True, False]:
            await p.mouse.move(x, y)
            await p.mouse.down()
            await p.mouse.move(x + 12, y + 8, steps=3)
            await p.wait_for_timeout(60)
            assert (await card.bounding_box())["x"] == left
            await p.mouse.move(x + right - left - 12, y + 5, steps=6)
            await p.wait_for_timeout(350)
            assert (await card.bounding_box())["x"] == right
            assert (await library.bounding_box())["x"] == left
            if cancel:
                await p.keyboard.press("Escape")
            await p.mouse.up()
            await p.wait_for_timeout(350)
            assert (await card.bounding_box())["x"] == (left if cancel else right)
        await undo.click()
        await f.get_by_role("button", name="预览首页").click()
        await f.locator(".dashboard-widget-editor").first.wait_for(state="detached")
        await f.get_by_role("button", name="继续编辑").click()
        await f.get_by_role("button", name="添加小组件与排序").click()
        await f.get_by_role("button", name="点按排序").click()
        await f.get_by_role("button", name="上移待办事项").click()
        await f.get_by_role("button", name="关闭小组件面板").click()
        await f.locator(".widget-sheet[open]").wait_for(state="hidden")
        await f.get_by_role("button", name="撤销上一步").click()
        await f.locator(".editor-done").click()
        await f.evaluate("window.open = url => {window.bookingTarget = url}")
        await f.locator(".library-reserve").click()
        assert await f.evaluate("window.bookingTarget") == "https://libsrs.fudan.edu.cn/h5/index.html#/home"
        assert not await f.locator(".library-toggle").count()
        counts = f.locator(".dashboard-library-counts")
        await counts.wait_for()
        assert await counts.locator("dt").count() == 3
        assert await counts.evaluate("""list => list.getBoundingClientRect().left >=
            document.querySelector('.library-total').getBoundingClientRect().right""")
        await f.get_by_role("button", name="编辑小组件", exact=True).click()
        library_handle = f.get_by_role("button", name="调整图书馆人数尺寸")
        await p.set_viewport_size({"width": 393, "height": 920})
        for size in ["1 × 1", "1 × 2"]:
            await library_handle.click()
            assert await box.locator(".size-choices button").all_text_contents() == ["1 × 1", "2 × 1", "1 × 2"]
            await box.get_by_text(size, exact=True).click()
            await box.wait_for(state="hidden")
            await counts.wait_for(state="hidden" if size == "1 × 1" else "visible")
            await check_grid()
        bounds = await counts.evaluate("""async list => {
            await Promise.allSettled(list.getAnimations().map(animation => animation.finished))
            const card = list.closest('.dashboard-library')
            const chart = card.querySelector('.library-share').getBoundingClientRect()
            const button = card.querySelector('.library-reserve').getBoundingClientRect()
            const rect = list.getBoundingClientRect()
            return [rect.top-chart.bottom, button.top-rect.bottom, card.getBoundingClientRect().bottom-button.bottom]
        }""")
        assert all(gap >= -0.5 for gap in bounds) and bounds[-1] <= 8, bounds
        await f.get_by_role("button", name="撤销上一步").click()
        await counts.wait_for(state="hidden")
        await f.get_by_role("button", name="撤销上一步").click()
        await p.set_viewport_size({"width": 1100, "height": 890})
        await counts.wait_for()
        await f.locator(".editor-done").click()
        for i, kind in enumerate(["clear", "rain", "rain", "overcast", "snow"]):
            await f.locator(".forecast-days button").nth(i).click()
            await f.locator(".sky[data-sky=" + kind + "]").wait_for()
            if kind == "clear":
                await f.locator(".clear-sun .clear-rays").wait_for()
                await f.locator(".clear-clouds").wait_for()
                assert await f.locator(".sky").evaluate("""sky => getComputedStyle(sky, '::after').content === 'none'""")
                assert await f.locator(".sky").evaluate("""sky => ['--zenith', '--horizon'].map(
                    key => getComputedStyle(sky).getPropertyValue(key).trim())""") == ["#1887ee", "#b2eaff"]
            assert await f.locator(".forecast-copy").evaluate("""copy =>
                [...copy.children].every(el => getComputedStyle(el).color === 'rgb(255, 255, 255)')""")
        await f.locator(".campus-switch button").nth(1).click()
        assert (
            await f.locator(".forecast-days button").first.get_attribute("aria-pressed")
            == "true"
        )
        await p.set_viewport_size({"width": 393, "height": 920})
        trigger = f.get_by_role("button", name="应用导航", exact=True)
        origin = await trigger.bounding_box()
        await trigger.click()
        sheet = f.locator(".more-sheet[open]")
        await sheet.wait_for()
        assert not await sheet.locator("header").count()
        assert await sheet.locator(".tool-services button").all_inner_texts() == ["邮箱", "日历", "待办"]
        assert await sheet.locator(".tool-preference").all_text_contents() == ["通用", "通知", "账号", "插件"]
        assert await sheet.locator(".tool-preference").evaluate_all("""rows =>
            ['general', 'notifications', 'account', 'plugins'].every((id, index) =>
                rows[index].querySelector('svg path').getAttribute('d') ===
                document.querySelector('#settings-tab-' + id + ' svg path').getAttribute('d'))""")
        assert await sheet.locator(".tool-footer .rail-button").inner_text() == "设置"
        close = sheet.get_by_role("button", name="关闭", exact=True)
        assert await close.bounding_box() == origin
        await close.click()
        await sheet.wait_for(state="hidden")
        await trigger.click()
        await p.keyboard.press("Escape")
        await sheet.wait_for(state="hidden")
        await trigger.click()
        await sheet.get_by_role("button", name="插件", exact=True).click()
        await f.locator("#settings-panel-plugins .plugins-panel").wait_for()
        await f.get_by_label("搜索插件", exact=True).fill("no-such-plugin")
        plugin_search_icon = await f.locator(".plugins-empty .icon path").get_attribute("d")
        await trigger.click()
        await sheet.locator(".tool-services button").filter(has_text="日历").click()
        await sheet.wait_for(state="hidden")
        await f.locator(".calendar-page").wait_for()
        f = await open_preview(p, "page.daily")
        assert await f.locator(".daily-filter > span:first-child").all_text_contents() == ["全部", "日程", "待办", "待确认"]
        assert await f.locator(".daily-filter:not(.is-active)").evaluate_all("""buttons =>
            buttons.length === 3 && buttons.every(button => {
                const style = getComputedStyle(button)
                return style.backgroundColor === 'rgba(0, 0, 0, 0)' &&
                    style.borderStyle === 'solid' && style.borderColor !== style.backgroundColor
            })""")
        for name in ["待办", "待确认", "日程", "全部"]:
            await f.locator(".daily-filter").filter(has_text=name).first.click()
            assert await f.locator(".daily-results .daily-list").count() == 1
        await f.locator(".daily-history-select").click()
        await f.locator(".daily-history-options button").nth(1).click()
        await f.locator(".daily-title-line h1").get_by_text("历史日报").wait_for()
        await f.locator(".daily-history-select").click()
        await f.locator(".daily-history-options button").first.click()
        for how in ["cancel", "escape", "save"]:
            await (
                f.locator(".daily-row .daily-action-btn")
                .filter(has_text="编辑")
                .first.click()
            )
            dialog = f.locator(".todo-panel")
            await dialog.wait_for()
            assert not await f.locator(".app-rail").is_visible()
            if how == "escape":
                await p.keyboard.press("Escape")
            else:
                await dialog.get_by_role(
                    "button", name="取消" if how == "cancel" else "保存"
                ).click()
            await dialog.wait_for(state="detached")
            assert not await f.locator("dialog[data-motion-copy]").count()
        await f.locator(".daily-edit-event").first.click()
        await f.get_by_role("button", name="关闭日程").click()
        await f.locator(".calendar-event-panel").wait_for(state="detached")
        f = await open_preview(p, "page.todos")
        await f.locator(".todos-add").click()
        await f.locator(".todo-panel input").first.fill("回归待办")
        await f.locator(".todo-panel").get_by_role("button", name="保存").click()
        await f.locator(".todo-panel").wait_for(state="detached")
        task = f.locator(".todo-row").filter(has_text="回归待办")
        await task.locator(".todo-check").click()
        await f.locator(".todos-filters button").nth(1).click()
        await task.wait_for()
        await p.emulate_media(reduced_motion="reduce")
        await task.locator(".todo-check").click()
        await f.locator(".todos-filters button").first.click()
        await task.wait_for()
        await p.emulate_media(reduced_motion="no-preference")
        f = await open_preview(p, "page.chat")
        await f.get_by_role("button", name="查看执行记录").first.click()
        await f.locator(".chat-trace").get_by_text("暂无执行记录。", exact=True).wait_for()
        f = await open_preview(p, "page.notices", "long", "dark")
        assert await f.locator(".notice-actions button").evaluate_all("""buttons =>
            buttons.length === 4 && buttons.every(button =>
                !button.innerText.trim() && button.querySelector('svg')?.getBoundingClientRect().width > 0 &&
                button.getAttribute('aria-label'))""")
        await f.get_by_role("button", name="筛选通知").click()
        await f.get_by_label("消息来源").select_option("jwc")
        await f.get_by_role("button", name="筛选通知").click()
        assert "教务处" in await f.locator(".notice-list-source").inner_text()
        assert await f.locator(".notice-open h2").count() == 8
        assert not await f.locator(".notice-source-badge").count()
        await f.get_by_role("button", name="AI 摘要", exact=True).click()
        await f.locator(".notice-row input").first.check()
        assert await f.locator(".notice-row input:checked").count() == 1
        f = await open_preview(p, "page.notices")
        await f.get_by_label("搜索通知标题").fill("no-such-notice")
        await f.get_by_text("没有匹配的通知", exact=True).wait_for()
        assert await f.locator(".notice-empty .icon path").get_attribute("d") == plugin_search_icon
        await f.get_by_label("搜索通知标题").fill("")
        assert await f.locator(".notice-source-badge").count() == 4
        assert await f.locator(".notice-list").evaluate("""list => {
            const row = list.querySelector('.notice-open')
            const {left, right} = list.getBoundingClientRect()
            const {top, height} = row.getBoundingClientRect()
            return [left + 2, right - 2].every(x =>
                row.contains(document.elementFromPoint(x, top + height / 2)))
        }""")
        assert await f.locator(".notice-open").first.evaluate("""row =>
            row.querySelector("h2").getBoundingClientRect().bottom <=
            row.querySelector(".notice-byline").getBoundingClientRect().top""")
        await f.get_by_role("button", name="未读", exact=True).click()
        assert await f.locator(".notice-open").count() == 3
        await f.locator(".notice-open").first.click()
        await f.locator(".notice-summary-button").click()
        await f.locator(".notice-summary-text").wait_for()
        await f.get_by_role("button", name="返回通知列表").click()
        await f.get_by_role("button", name="一键已读").click()
        await f.get_by_role("button", name="确认已读").click()
        await f.locator(".notice-empty").get_by_text("暂无通知", exact=True).wait_for()
        assert await f.locator(".notice-empty .icon path").get_attribute("d") != plugin_search_icon
        await f.locator(".notice-read-panel").wait_for(state="detached")
        f = await open_preview(p, "settings.sources")
        handles = f.locator(".source-drag-handle")
        names = f.locator(".source-info strong")
        await handles.first.wait_for()
        initial = await names.all_text_contents()
        start = await handles.first.bounding_box()
        end = await handles.nth(2).bounding_box()
        x = start["x"] + start["width"] / 2
        for cancel in [True, False]:
            await p.mouse.move(x, start["y"] + start["height"] / 2)
            await p.mouse.down()
            await p.mouse.move(x, end["y"] + end["height"] / 2, steps=6)
            await f.locator(".source-list .is-dragging").wait_for()
            if cancel:
                await p.keyboard.press("Escape")
            await p.mouse.up()
            await f.locator('.sources-panel[aria-busy="false"]').wait_for()
            expected = initial if cancel else [initial[1], initial[2], initial[0], *initial[3:]]
            assert await names.all_text_contents() == expected
            assert await f.evaluate("""async () =>
                (await window.fdunav.host.sources.list()).data.map(source => source.name)""") == expected
        f = await open_preview(p, "settings.llm")
        await f.locator("#llm-connectionTestPrompt-label").click()
        await p.wait_for_timeout(300)
        await f.locator("#llm-connectionTestPrompt-label").click()
        await p.wait_for_timeout(300)
        assert await f.locator("#llm-connectionTestPrompt-body").evaluate(
            "e=>e.offsetHeight===0"
        )
        await f.locator(".llm-panel .llm-actions [type=submit]").first.click()
        await f.get_by_text("配置已保存。", exact=True).wait_for()
        await f.get_by_role("button", name="测试连接", exact=True).first.click()
        await f.get_by_text("连接成功", exact=False).first.wait_for()
        f = await open_preview(p, "page.mail")
        await f.locator(".mail-row-open").first.click()
        await f.locator(".mailbox-reader").wait_for()
        await p.set_viewport_size({"width": 1200, "height": 820})
        await p.wait_for_timeout(350)
        for part in ["sidebar", "list-pane", "reader"]:
            assert await f.locator(".mailbox-" + part).is_visible(), part
        await p.close()
        print("Interactive checks passed", flush=True)

        async def sweep(worker):
            page = await new_page(1000)
            await page.emulate_media(reduced_motion="reduce")
            await page.goto(path + "#size=auto")
            await page.locator("iframe").wait_for()
            app = page.frames[1]
            await app.locator(".campus-tabs").wait_for()
            for s, scene in enumerate(scenes):
                if s % 4 != worker:
                    continue
                await page.set_viewport_size(
                    {"width": sizes[s % len(sizes)], "height": 880}
                )
                for index, route in enumerate(routes):
                    theme = "dark" if (index + s) % 2 else "light"
                    await page.evaluate(
                        """([r,s,t])=>{
                        document.querySelector('#route').value=r
                        document.querySelector('#state').value=s
                        document.querySelector('#theme').value=t
                        render()
                    }""",
                        [route, scene, theme],
                    )
                    await app.wait_for_function(
                        'expected=>window.name===expected && document.querySelector(".campus-tabs")',
                        arg=await page.locator("iframe").get_attribute("name"),
                    )
                    await page.wait_for_timeout(100)
                    info = await app.evaluate("""()=>{
                        const m=document.querySelector('.main-content')
                        return [m?.innerText.trim().length || 0,m?.scrollWidth-m?.clientWidth,document.documentElement.dataset.theme,
                            [...document.querySelectorAll('.main-content [role=alert]')].filter(n=>n.offsetHeight).map(n=>n.innerText.slice(0,50))]
                    }""")
                    if (
                        not info[0]
                        or info[1] > 2
                        or info[2] != theme
                        or (scene == "normal" and info[3])
                    ):
                        errors.append((route, scene, info))
                print(scene, "checked", flush=True)
            await page.close()

        if "--all" in sys.argv:
            await asyncio.gather(*(sweep(i) for i in range(4)))
        await browser.close()
        assert not errors, errors[:15]


asyncio.run(run())
