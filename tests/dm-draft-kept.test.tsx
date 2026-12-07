import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { JSDOM } from "jsdom";
import { DmThread } from "@/components/dm/dm-thread";
import { clearDmDrafts, dmDraft, rememberDmDraft } from "@/lib/social/dm-drafts";

test("an unsent draft is remembered per conversation until it is emptied", () => {
  clearDmDrafts();
  rememberDmDraft("thread-a", "half a thought");
  assert.equal(dmDraft("thread-a"), "half a thought");
  assert.equal(dmDraft("thread-b"), "");
  rememberDmDraft("thread-a", "");
  assert.equal(dmDraft("thread-a"), "");
  rememberDmDraft("thread-a", "again");
  clearDmDrafts();
  assert.equal(dmDraft("thread-a"), "");
});

test("typed text is still in the message box after the conversation closes and reopens", async (t) => {
  clearDmDrafts();
  const dom = new JSDOM("<div id='root'></div>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  dom.window.HTMLElement.prototype.scrollTo = () => {};
  t.mock.method(globalThis, "fetch", async () => Response.json({ messages: [], total: 0 }));
  const { createRoot } = await import("react-dom/client");
  const settle = () =>
    React.act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  const open = async (conversationId: string) => {
    const root = createRoot(document.getElementById("root")!);
    await React.act(async () => {
      root.render(
        <DmThread conversationId={conversationId} onBack={() => {}} onClose={() => {}} />,
      );
    });
    await settle();
    return root;
  };
  const box = () => document.querySelector<HTMLTextAreaElement>("textarea")!;
  const type = async (text: string) => {
    const setValue = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    await React.act(async () => {
      setValue.call(box(), text);
      box().dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  };
  try {
    let root = await open("fixture-thread");
    assert.equal(box().value, "");
    await type("a long message I have not sent yet");
    await React.act(() => root.unmount());

    root = await open("fixture-thread");
    assert.equal(box().value, "a long message I have not sent yet");
    await React.act(() => root.unmount());

    root = await open("another-thread");
    assert.equal(box().value, "", "a draft belongs to its own conversation");
    await React.act(() => root.unmount());
  } finally {
    clearDmDrafts();
    dom.window.close();
  }
});
