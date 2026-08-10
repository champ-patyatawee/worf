import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { buildContentParts, getImageFilesFromDataTransfer } from "../utils/imageInput";
import { chatSessionStore } from "../stores/chatSessionStore";

function createStreamResponse() {
  let calls = 0;
  const encoder = new TextEncoder();
  return {
    ok: true,
    body: {
      getReader() {
        return {
          read() {
            if (calls === 0) {
              calls++;
              return Promise.resolve({
                done: false,
                value: encoder.encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n'),
              });
            }
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    },
  };
}

function mockInvoke(cmd: string, args?: any) {
  switch (cmd) {
    case "create_chat_message":
      return Promise.resolve({
        id: `msg-${Date.now()}`,
        chat_id: args?.chatId,
        role: args?.role,
        content: args?.content,
        created_at: new Date().toISOString(),
      });
    case "list_providers":
      return Promise.resolve([
        { id: "p1", name: "Provider", api_url: "https://api.test.com/v1", api_key: "key", model: "m1", is_active: true, is_default: true },
      ]);
    case "list_chat_sessions":
      return Promise.resolve([{ id: "s1", title: "Session" }]);
    case "get_chat_messages":
      return Promise.resolve([]);
    case "save_message_images":
      return Promise.resolve(undefined);
    case "get_message_images":
      return Promise.resolve([]);
    default:
      return Promise.resolve(undefined);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(invoke).mockImplementation(mockInvoke as any);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(createStreamResponse()));
  chatSessionStore.setActiveSession(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildContentParts", () => {
  it("returns the text string when no images are provided", () => {
    expect(buildContentParts("hello")).toBe("hello");
    expect(buildContentParts("hello", [])).toBe("hello");
    expect(buildContentParts("hello", undefined)).toBe("hello");
  });

  it("returns text + image_url parts when images are provided", () => {
    const parts = buildContentParts("hello", ["data:image/png;base64,AAA", "data:image/jpeg;base64,BBB"]);
    expect(parts).toEqual([
      { type: "text", text: "hello" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,BBB" } },
    ]);
  });
});

describe("getImageFilesFromDataTransfer", () => {
  it("returns only image files from a file list", () => {
    const imageFile = new File(["image"], "photo.png", { type: "image/png" });
    const textFile = new File(["hello"], "note.txt", { type: "text/plain" });
    const files = getImageFilesFromDataTransfer([imageFile, textFile] as unknown as DataTransferItemList);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe("photo.png");
    expect(files[0].type).toBe("image/png");
  });

  it("handles DataTransferItem entries via getAsFile", () => {
    const imageFile = new File(["image"], "photo.png", { type: "image/png" });
    const textFile = new File(["hello"], "note.txt", { type: "text/plain" });
    const items = [
      { getAsFile: () => imageFile },
      { getAsFile: () => textFile },
    ] as unknown as DataTransferItemList;
    const files = getImageFilesFromDataTransfer(items);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe("photo.png");
  });

  it("returns empty array for null input", () => {
    expect(getImageFilesFromDataTransfer(null)).toEqual([]);
  });
});

describe("sendMessage image handling", () => {
  it("saves attached images via save_message_images and creates the user message", async () => {
    await chatSessionStore.sendMessage("s1", "hello", undefined, undefined, ["data:image/png;base64,AAA"]);

    expect(invoke).toHaveBeenCalledWith("create_chat_message", {
      chatId: "s1",
      role: "user",
      content: "hello",
    });
    expect(invoke).toHaveBeenCalledWith("save_message_images", {
      messageId: expect.any(String),
      images: ["data:image/png;base64,AAA"],
    });
  });

  it("does not call save_message_images when no images are attached", async () => {
    await chatSessionStore.sendMessage("s1", "hello");

    expect(invoke).toHaveBeenCalledWith("create_chat_message", {
      chatId: "s1",
      role: "user",
      content: "hello",
    });
    expect(invoke).not.toHaveBeenCalledWith("save_message_images", expect.anything());
  });

  it("exposes the attached images on the stored user message", async () => {
    await chatSessionStore.sendMessage("s1", "hello", undefined, undefined, ["data:image/png;base64,AAA"]);

    const userMsg = chatSessionStore.messages.find((m) => m.role === "user");
    expect(userMsg?.images).toEqual(["data:image/png;base64,AAA"]);
  });
});
