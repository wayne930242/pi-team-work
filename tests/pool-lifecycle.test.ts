import assert from "node:assert/strict";
import {test} from "node:test";
import {encode} from "@toon-format/toon";
import {CAPS, fakeTtt, loadPi, showToon} from "./helpers.ts";

const shown = {match:["show"], stdout:showToon({priority:2})};
test("start reports priority and canonical ticket after a successful claim; pickup only reports priority", async () => {
	const f = fakeTtt([CAPS, shown, {match:["claim"]}]); const pi = loadPi(f.env);
	const events: unknown[] = [];
	pi.on("teamwork:started", event => { events.push(event); assert.equal(f.work().at(-1)?.[0], "claim"); throw Error("unavailable listener"); });
	for (const action of ["pickup", "start"]) {
		const r = await pi.call({action, ticket:"42"}, {cwd:f.dir}); assert.equal(r.details.priority, 2); assert.match(r.text,/priority: 2/i);
	}
	assert.deepEqual(events,[{v:1,sessionId:"session-1",cwd:f.dir,ticket:"SKALD-42",title:"Fix the dice roller",priority:2}]);
});
test("a posted release and a successful close notify; previews and refused writes never do", async () => {
	const f = fakeTtt([CAPS,shown,{match:["claim"],code:8}, {match:["order","list"]}, {match:["done"]},
		{match:["handoff","--dry-run"],stdout:encode({at:"now",digest:"sig",comment:[{body:"verified"}]})},{match:["handoff","--digest"]}]);
	const pi=loadPi(f.env); const events: unknown[]=[];
	for(const kind of ["started","handoff","closed"]) pi.on(`teamwork:${kind}`,e=>events.push([kind,e]));
	const ticket="SKALD-42", opts={cwd:f.dir}; const h={action:"handoff",ticket,branch:"feat/x",head:"abc",next:"Ship", release:true};
	await assert.rejects(pi.call({action:"start",ticket},opts)); await pi.call(h,opts); await pi.call(h,{...opts,answer:true});
	await pi.call({action:"close",ticket,message:"Completed",mergedSha:"abc"},opts);
	const common={v:1,sessionId:"session-1",cwd:f.dir,ticket};
	assert.deepEqual(events,[["handoff",{...common,release:true,next:"Ship"}],["closed",{...common,mergedSha:"abc"}]]);
});
