module.exports = async ({
  load,
  run,
  input,
  at,
  click,
  shot,
  check,
  win,
  wait,
}) => {
  const assert = require("node:assert/strict");
  const fixed = ["properties", "style", "transform", "layer"];
  const verifyTabs = async () =>
    assert.ok(
      await run(
        `['properties','style','transform','layer'].every(k=>document.querySelector('#properties .property-tabs button[data-tab="'+k+'"]'))`,
      ),
    );
  await check(
    "fixed inspector pages remain selectable and permit normal map selection",
    async () => {
      for (const tab of ["properties", "style", "transform"]) {
        await load(
          `addFeature(p,'building',[{x:200,y:200},{x:400,y:200},{x:400,y:400},{x:200,y:400}],{id:'house'});`,
        );
        await verifyTabs();
        await click(`#properties .property-tabs button[data-tab=${tab}]`);
        const metrics = await run(
          `(()=>{const pane=document.querySelector('#properties .property-tab-pane[data-tab=${tab}]'),hint=pane.querySelector('.inspector-empty-hint'),r=pane.getBoundingClientRect(),q=hint.getBoundingClientRect();return{text:hint.textContent,visible:!pane.hidden,delta:Math.abs(q.y+q.height/2-r.y-r.height/2)}})()`,
        );
        assert.equal(metrics.text, "选择对象以开始");
        assert.equal(metrics.visible, true);
        assert.ok(metrics.delta < 1.5);
        await shot("empty-" + tab, ".inspector");
        await input.click(await at(300, 300));
        await wait(150);
        assert.deepEqual(await run("__ofmpSelectionSummary().selected"), [
          "house",
        ]);
        assert.equal(
          await run(
            `document.querySelector('#properties .property-tabs button.active').dataset.tab`,
          ),
          tab,
        );
        assert.equal(
          await run(
            `document.querySelector('#properties .property-tab-pane:not([hidden]) .inspector-empty-hint')?.textContent||''`,
          ),
          "",
        );
        await input.key("Escape");
        await wait(150);
        await verifyTabs();
        await click(`#properties .property-tabs button[data-tab=${tab}]`);
        assert.equal(
          await run(
            `document.querySelector('#properties .property-tab-pane:not([hidden]) .inspector-empty-hint').textContent`,
          ),
          "选择对象以开始",
        );
      }
      return {};
    },
  );
  await check(
    "layer content centres vertically and remains usable in short windows",
    async () => {
      await load();
      await click("#properties .property-tabs button[data-tab=layer]");
      const values = [];
      for (const height of [1100, 800, 650]) {
        win.setSize(1800, height);
        await wait(200);
        const m = await run(
          `(()=>{const p=document.querySelector('#properties .property-tab-pane[data-tab=layer]'),c=p.querySelector('.layer-properties'),r=p.getBoundingClientRect(),q=c.getBoundingClientRect();return{delta:Math.abs(r.y+r.height/2-q.y-q.height/2),top:q.y-paneTop(),height:q.height,paneHeight:r.height};function paneTop(){return p.getBoundingClientRect().top}})()`,
        );
        assert.ok(m.delta < 2, JSON.stringify(m));
        assert.ok(m.top >= -1);
        values.push({ height, ...m });
        await shot("layer-centred-" + height, ".inspector");
      }
      return { values };
    },
  );
  await check(
    "fixed pages survive fill engineering and side-range workflows",
    async () => {
      await load(
        `addFeature(p,'primary',[{x:100,y:350},{x:900,y:350}],{id:'smart',extensions:{smartRoad:{enabled:true}},style:{widthM:10}})`,
      );
      await click("#fillTool");
      await verifyTabs();
      await click("#properties .property-tabs button[data-tab=properties]");
      assert.equal(
        await run(
          `document.querySelector('#properties .property-tab-pane:not([hidden])').textContent`,
        ),
        "选择对象以开始",
      );
      await input.key("Escape");
      await click("#engineeringTool");
      await verifyTabs();
      await click("#properties .property-tabs button[data-tab=properties]");
      await input.click(await at(400, 350));
      assert.ok(
        (await run("__ofmpSelectionSummary().selected")).includes("smart"),
      );
      await input.key("Escape");
      await input.click(await at(400, 350));
      await click("#properties .property-tabs button[data-tab=road]");
      await click("[data-side-range=true]");
      await verifyTabs();
      await shot("side-range-tabs", ".inspector");
      await input.key("Escape");
      return {};
    },
  );
  await check(
    "choosing an empty object page exits drawing and selects the next clicked object",
    async () => {
      await load(
        `addFeature(p,'building',[{x:200,y:200},{x:400,y:200},{x:400,y:400},{x:200,y:400}],{id:'target'});`,
      );
      await click("[data-tool=draw]");
      await click("#properties .property-tabs button[data-tab=properties]");
      assert.equal(await run("__ofmpSelectionSummary().tool"), "select");
      await input.click(await at(300, 300));
      assert.deepEqual(await run("__ofmpSelectionSummary().selected"), [
        "target",
      ]);
      return {};
    },
  );
};
