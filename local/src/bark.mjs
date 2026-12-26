export function parseBarkDeviceKey(input) {
  const value = String(input || "").trim();
  let candidate = value;
  if (/^https?:\/\//i.test(value)) {
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error("这不是有效的 Bark 测试 URL。");
    }
    candidate = url.pathname.split("/").filter(Boolean)[0] || "";
    if (candidate === "push") {
      throw new Error("请粘贴 Bark 首页完整的测试 URL，而不是 /push 接口地址。");
    }
  }
  candidate = candidate.replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(candidate)) {
    throw new Error("没有识别到 Bark device key，请粘贴 Bark 首页的测试 URL。");
  }
  return candidate;
}
