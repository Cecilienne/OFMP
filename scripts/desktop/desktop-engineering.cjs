const projectRoot = require("../helpers/project-root.cjs");
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

app.commandLine.appendSwitch('disable-gpu');
const output = path.join(projectRoot, ".desktop-test",
  'engineering-v2-' + Date.now());
app.setPath('userData', path.join(output, 'profile'));
const timeout = setTimeout(() => app.exit(1), 90000);

app.on('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const wait = (ms = 130) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = (source) => wc.executeJavaScript(source);
    const screen = (x, y) => run(`(()=>{const p=new DOMPoint(${x},${y}).matrixTransform(document.getElementById('map').getScreenCTM());return{x:Math.round(p.x),y:Math.round(p.y)}})()`);
    const clickScreen = async ({ x, y }) => {
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      await wait();
    };
    const click = async (x, y) => clickScreen(await screen(x, y));
    const button = async (selector) => {
      const p = await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`);
      await clickScreen(p);
    };
    const press = async (key, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers });
      await wait(280);
    };
    try {
      await fs.mkdir(output, { recursive: true });
      win.setSize(1400, 940);
      await run(`(async()=>{const {createProject}=await import('./src/editor/model/model.js');const p=createProject();p.name='工程重构测试';p.extent={width:360,height:300};p.extensions.display={lodEnabled:false};const t=new DataTransfer();t.items.add(new File([JSON.stringify(p)],'blank.ofmp'));const i=document.getElementById('fileOpen');i.files=t.files;i.dispatchEvent(new Event('change'))})()`);
      await wait(500);
      await button('#engineeringTool');
      assert.equal(await run(`document.getElementById('engineeringOptions').hidden`), false);
      assert.equal(await run(`document.querySelector('[data-engineering-guide="select"]').textContent`), '编辑');
      assert.ok(await run(`(()=>{window.__tabs=[...document.querySelectorAll('.property-tabs button')].map((button)=>button.textContent);return ['道路','对象','工程'].every((name)=>window.__tabs.includes(name))})()`),
        '工程设置应使用共享的道路、对象、工程选项卡');
      assert.equal(await run(`document.querySelector('.property-tabs [data-tab="engineering"]').classList.contains('active')`), true);
      assert.ok(await run(`!!document.querySelector('[data-tab="engineering"] + .property-tab-pane #engineeringIgnoreWarnings')`) ||
        await run(`!!document.querySelector('.property-tab-pane #engineeringIgnoreWarnings')`),
        '忽略黄色警告只应出现在工程选项卡中');
      assert.equal(await run(`!!document.querySelector('#engineeringOptions #engineeringIgnoreWarnings')`), false);
      await press('Alt');
      assert.ok(await run(`!!document.querySelector('.layer-picker')`),
        '工程模式中 Alt 应打开图层选择');
      await press('Enter');
      assert.equal(await run(`document.getElementById('engineeringOptions').hidden`), false);
      await button('[data-engineering-guide="line"]');
      await click(20, 60); await click(160, 60);
      await click(300, 70);
      await press('Escape');
      assert.equal(await run(`document.querySelector('[data-engineering-guide="select"]').classList.contains('active')`), true);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#298365"]').length`), 0,
        'Esc 返回选择时不能留下绘制草稿');
      await button('[data-engineering-guide="line"]');
      await click(220, 80); await click(220, 220);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`), 2);
      await button('[data-engineering-guide="spiral"]');
      await click(100, 60); await click(220, 140);
      const candidatesBefore = await run(`[...document.querySelectorAll('.engineering-candidate')].map((button)=>({label:button.textContent,active:button.classList.contains('active')}))`);
      assert.equal(candidatesBefore.filter((item) => item.label.includes('圆弧')).length, 4,
        '两条相交直线应保留四个复合方向');
      assert.ok(candidatesBefore.some((item) => item.label.includes('双段欧拉')),
        '有解的双段欧拉应保留在候选中');
      assert.ok(candidatesBefore.find((item) => item.active)?.label.includes('圆弧'),
        '单段无解时应默认选复合线形');
      if (candidatesBefore.length > 1) {
        await press('2');
        assert.equal(await run(`document.querySelectorAll('.engineering-candidate')[1]?.classList.contains('active')`), true,
          '工程候选出现时数字键应选择第二条候选缓和曲线');
        assert.equal(await run(`!!document.querySelector('.layer-picker')`), false,
          '候选数字键不能打开图层选择');
      }
      assert.equal(await run(`getComputedStyle(document.querySelector('.engineering-candidate:not(.active)')).backgroundColor`),
        'rgb(248, 250, 247)', '未选中候选的底色应与线形明显区分');
      assert.ok(await run(`document.querySelector('.engineering-candidate svg path:last-child').getBBox().width > 45`),
        '候选草图应以缓和曲线为主要取景范围');
      assert.equal(await run(`document.querySelector('[data-engineering-guide="select"]').classList.contains('active')`), true,
        '生成后应回到选择工具');
      await button('[data-engineering-guide="spiral"]');
      await click(100, 60); await click(220, 140);
      assert.equal(await run(`document.querySelectorAll('.engineering-candidate').length`),
        candidatesBefore.length,
        '不移动参考元素、重复生成时候选数量必须稳定');
      assert.ok(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#1378a1"]').length`) > 0,
        '选中的复合曲线应使用选中颜色');
      const handleBefore = await run(`(()=>{const h=document.querySelector('[data-engineering-handle$=":centerArc"]');return h?{x:Number(h.getAttribute('cx')),y:Number(h.getAttribute('cy'))}:null})()`);
      assert.ok(handleBefore, '复合工程线形应显示圆心控制柄');
      const handleStart = await screen(handleBefore.x, handleBefore.y);
      const handleEnd = await screen(handleBefore.x +
        Math.sign(handleBefore.x - 220) * 12,
      handleBefore.y + Math.sign(handleBefore.y - 60) * 12);
      wc.sendInputEvent({ type: 'mouseMove', ...handleStart });
      wc.sendInputEvent({ type: 'mouseDown', ...handleStart,
        button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseMove', ...handleEnd,
        button: 'left', mouseButtons: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...handleEnd,
        button: 'left', clickCount: 1 });
      await wait(250);
      const handleAfter = await run(`(()=>{const h=document.querySelector('[data-engineering-handle$=":centerArc"]');return h?{x:Number(h.getAttribute('cx')),y:Number(h.getAttribute('cy'))}:null})()`);
      assert.ok(Math.hypot(handleAfter.x - handleBefore.x,
        handleAfter.y - handleBefore.y) > 3,
      '圆心控制柄拖动后应沿角平分线改变半径');
      await press('Enter');
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 1);
      assert.equal(await run(`document.getElementById('engineeringOptions').hidden`), false);
      assert.ok(await run(`['道路','对象','样式','变换','工程'].every((name)=>[...document.querySelectorAll('.property-tabs button')].some((button)=>button.textContent===name))`),
        '选中生成的路径时共享选项卡都应可切换');
      await press('G');
      assert.equal(await run(`document.getElementById('simplifyDialog')?.open`), true,
        'G 应打开简化节点');
      assert.equal(await run(`document.getElementById('simplifyTolerance').value`), '0.2');
      await press('G');
      assert.equal(await run(`document.getElementById('simplifyDialog')?.open || false`), false,
        '再次按 G 应以记忆偏差确认并关闭');
      await press('Z', ['control']);
      await wait(350);
      await press('Z', ['control']);
      await wait(350);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 0);
      await button('[data-engineering-guide="circle"]');
      await click(100, 180);
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(140, 180)) });
      await wait();
      assert.equal(await run(`document.querySelector('.engineering-radius-prompt').hidden`), false);
      assert.equal(await run(`getComputedStyle(document.querySelector('.engineering-radius-prompt')).pointerEvents`), 'none',
        '半径提示框应让鼠标操作透传到底下的地图');
      assert.equal(await run(`(()=>{const input=document.querySelector('.engineering-radius-prompt input');return document.activeElement===input&&input.selectionStart===0&&input.selectionEnd===input.value.length})()`), true,
        '第二点出现半径框时应自动选中全部数值');
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(160, 180)) });
      await wait();
      assert.ok(Math.abs(Number(await run(`document.querySelector('.engineering-radius-prompt input').value`)) - 60) < 0.2,
        '未输入时半径应随鼠标实时更新，即使输入框已获得焦点');
      assert.equal(await run(`(()=>{const input=document.querySelector('.engineering-radius-prompt input');return input.selectionStart===0&&input.selectionEnd===input.value.length})()`), true,
        '半径随鼠标更新后仍应可以直接键入数值替换');
      assert.equal(await run(`getComputedStyle(document.querySelector('.engineering-radius-prompt')).borderTopLeftRadius`), '0px');
      assert.equal(await run(`getComputedStyle(document.querySelector('.engineering-radius-prompt input')).marginTop`), '0px');
      await fs.writeFile(path.join(output, 'radius-prompt.png'),
        (await wc.capturePage()).toPNG());
      await run(`(()=>{const input=document.querySelector('.engineering-radius-prompt input');input.focus();input.value='25';input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await press('Enter');
      assert.ok(await run(`!![...document.querySelectorAll('[data-engineering-radius] text')].find((element)=>Math.abs(Number(element.textContent.slice(1))-25)<0.2)`),
        '半径框应接受数值并据此完成圆');
      await press('Z', ['control']);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] circle[fill="none"]').length`), 0,
        '完成圆后的 Ctrl+Z 应撤销整圆');
      await press('Escape');
      assert.equal(await run(`document.querySelector('.engineering-radius-prompt').hidden`), true,
        'Esc 后不能留下半径输入框');
      await button('[data-engineering-guide="arc"]');
      await click(250, 250);
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(270, 250)) });
      await wait();
      await run(`(()=>{const input=document.querySelector('.engineering-radius-prompt input');input.value='40';input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await press('Enter');
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(250, 300)) });
      await click(250, 300);
      assert.ok(await run(`!![...document.querySelectorAll('[data-engineering-radius] text')].find((element)=>Math.abs(Number(element.textContent.slice(1))-40)<0.2)`),
        '圆心、起点、端点模式输入半径回车后应使用 40m 半径');
      await press('Z', ['control']);
      await button('[data-engineering-guide="circle"]');
      await click(40, 180);
      wc.sendInputEvent({ type: 'mouseMove', ...(await screen(60, 180)) });
      await wait();
      await run(`(()=>{const input=document.querySelector('.engineering-radius-prompt input');input.value='bad';input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await press('Escape');
      assert.equal(await run(`document.querySelector('[data-engineering-guide="select"]').classList.contains('active')`), true,
        '半径框聚焦时 Esc 仍须取消当前圆');
      assert.equal(await run(`document.querySelector('.engineering-radius-prompt').hidden`), true);
      await button('[data-engineering-guide="line"]');
      const beforeRecovery = await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`);
      await click(30, 220); await click(30, 220);
      assert.ok(await run(`document.querySelector('#engineeringStatus').textContent.includes('线段长度过小')`),
        '零长度参考线应提示实际错误');
      await click(50, 220);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`), beforeRecovery + 1,
        '无效半径状态不能阻止随后创建线段');
      assert.equal(await run(`document.querySelector('#engineeringStatus').textContent.includes('线段长度过小')`), false,
        '有效绘制后不能保留上次失败的错误');
      await press('Z', ['control']);
      await button('[data-engineering-guide="circle"]');
      await click(100, 180); await click(140, 180);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] circle[fill="none"]').length`), 1);
      assert.ok(await run(`!![...document.querySelectorAll('[data-engineering-radius] text')].find((element)=>Math.abs(Number(element.textContent.slice(1))-40)<0.2)`));
      await button('[data-engineering-guide="select"]');
      await press('G');
      assert.equal(await run(`document.getElementById('engineeringOptions').hidden`), false);
      await button('[data-engineering-guide="line"]');
      await click(100, 100); await click(100, 260);
      await button('[data-engineering-guide="trim"]');
      await click(140, 180);
      assert.ok(await run(`!!document.querySelector('[data-engineering-overlay] path[d*="A"]')`),
        '圆与线相交后可按点击位置修剪成圆弧');
      await button('[data-engineering-guide="line"]');
      await click(280, 130); await click(280, 200);
      await click(320, 130); await click(320, 200);
      const beforeStroke = await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`);
      await button('[data-engineering-guide="trim"]');
      const trimStart = await screen(280, 160),
        trimEnd = await screen(320, 160);
      wc.sendInputEvent({ type: 'mouseMove', ...trimStart });
      wc.sendInputEvent({ type: 'mouseDown', ...trimStart,
        button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseMove', ...trimEnd,
        button: 'left', mouseButtons: 1 });
      wc.sendInputEvent({ type: 'mouseUp', ...trimEnd,
        button: 'left', clickCount: 1 });
      await wait(200);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`),
        beforeStroke - 2, '拖动修剪应连续删除经过的两条孤立线段');
      await button('[data-engineering-guide="select"]');
      const start = await screen(280, 250);
      wc.sendInputEvent({ type: 'mouseMove', ...start });
      wc.sendInputEvent({ type: 'mouseDown', ...start,
        button: 'left', clickCount: 2 });
      wc.sendInputEvent({ type: 'mouseUp', ...start,
        button: 'left', clickCount: 2 });
      await wait();
      await click(320, 250);
      await press('Enter');
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 1,
        '工程模式中仍可使用普通绘图');
      await press('Z', ['control']);
      await wait(300);
      assert.equal((await run(`window.__ofmpMemoryDebug()`)).featureCount, 0,
        '撤销应先撤销刚绘制的普通道路');
      await button('[data-engineering-guide="line"]');
      const beforeLineUndo = await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`);
      await click(70, 40); await click(70, 90);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`), beforeLineUndo + 1);
      await press('Z', ['control']);
      assert.equal(await run(`document.querySelectorAll('[data-engineering-overlay] path[stroke="#496a5a"]').length`), beforeLineUndo,
        '完成线段后的 Ctrl+Z 应撤销整段');
      console.log('ENGINEERING_V2_OK', output);
      clearTimeout(timeout); app.quit();
    } catch (error) {
      console.error('ENGINEERING_V2_FAILED', error, await run(`window.__tabs || []`));
      try { await fs.writeFile(path.join(output, 'failure.png'),
        (await wc.capturePage()).toPNG()); } catch (_) {}
      clearTimeout(timeout); app.exit(1);
    }
  }));

require("../../electron/main.cjs");
