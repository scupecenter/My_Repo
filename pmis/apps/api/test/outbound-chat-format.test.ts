import { describe, expect, it } from "vitest";
import { chatText, chatUrlError } from "../src/integrations/outbound.schema";

describe("outbound chat format (N-094)", () => {
  it("accepts only the incoming-webhook hosts of Slack and Teams, over https, without credentials or a port", () => {
    expect(chatUrlError("slack", "https://hooks.slack.com/services/T000/B000/XXXX")).toBeNull();
    expect(chatUrlError("slack", "https://evil.example/hooks.slack.com")).not.toBeNull();
    expect(chatUrlError("slack", "http://hooks.slack.com/services/a")).not.toBeNull();
    expect(chatUrlError("slack", "https://user:pw@hooks.slack.com/services/a")).not.toBeNull();
    expect(chatUrlError("slack", "https://hooks.slack.com:8443/services/a")).not.toBeNull();
    expect(chatUrlError("slack", "https://hooks.slack.com.evil.example/services/a")).not.toBeNull();
    expect(chatUrlError("teams", "https://contoso.webhook.office.com/webhookb2/abc")).toBeNull();
    expect(chatUrlError("teams", "https://prod-12.westus.logic.azure.com:8443/workflows/abc")).not.toBeNull();
    expect(chatUrlError("teams", "https://prod-12.westus.logic.azure.com/workflows/abc")).toBeNull();
    expect(chatUrlError("teams", "https://hooks.slack.com/services/a")).not.toBeNull();
    expect(chatUrlError("teams", "not a url")).not.toBeNull();
  });

  it("the message is the kind and the title only, on one line, at most 300 characters of title", () => {
    expect(chatText({ event: "task_assigned", title: "Survey at site 7" })).toBe("PMIS: task assigned - Survey at site 7");
    expect(chatText({ event: "import_batch", title: "a\nb\r\nc" })).toBe("PMIS: import batch - a b c");
    expect(chatText({ event: "absence_alert", title: "x".repeat(500) }).length).toBe("PMIS: absence alert - ".length + 300);
    expect(chatText({})).toBe("PMIS: notice");
    expect(chatText({ event: "followed_change", title: "Register X" }, "Site PM")).toBe("Site PM: followed change - Register X");
  });
});
