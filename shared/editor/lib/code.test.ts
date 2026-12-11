import { refractor } from "refractor/core";
import Storage from "../../utils/Storage";
import {
  codeLanguages,
  getRefractorLangForLanguage,
  getLabelForLanguage,
  setRecentlyUsedCodeLanguage,
  getRecentlyUsedCodeLanguage,
  getFrequentCodeLanguages,
} from "./code";

describe("getRefractorLangForLanguage", () => {
  it("should return the correct lang identifier for a given language", () => {
    expect(getRefractorLangForLanguage("javascript")).toBe("javascript");
    expect(getRefractorLangForLanguage("mermaid")).toBe("mermaid");
    expect(getRefractorLangForLanguage("mermaidjs")).toBe("mermaid");
    expect(getRefractorLangForLanguage("xml")).toBe("markup");
    expect(getRefractorLangForLanguage("diff")).toBe("diff");
    expect(getRefractorLangForLanguage("fortran")).toBe("fortran");
    expect(getRefractorLangForLanguage("cisco-ios")).toBe("cisco-ios");
    expect(getRefractorLangForLanguage("cisco")).toBe("cisco-ios");
    expect(getRefractorLangForLanguage("ios")).toBe("cisco-ios");
    expect(getRefractorLangForLanguage("routeros")).toBe("routeros");
    expect(getRefractorLangForLanguage("mikrotik")).toBe("routeros");
    expect(getRefractorLangForLanguage("ros")).toBe("routeros");
    expect(getRefractorLangForLanguage("junos")).toBe("junos");
    expect(getRefractorLangForLanguage("juniper")).toBe("junos");
    expect(getRefractorLangForLanguage("arista-eos")).toBe("arista-eos");
    expect(getRefractorLangForLanguage("fortios")).toBe("fortios");
    expect(getRefractorLangForLanguage("huawei-vrp")).toBe("huawei-vrp");
    expect(getRefractorLangForLanguage("vyos")).toBe("vyos");
    expect(getRefractorLangForLanguage("unknown")).toBeUndefined();
    expect(getRefractorLangForLanguage("")).toBeUndefined();
  });
});

describe("codeLanguages", () => {
  it("should load and register a syntax for every language", async () => {
    for (const { lang, loader } of Object.values(codeLanguages)) {
      if (!loader) {
        continue;
      }
      refractor.register(await loader());
      expect(refractor.registered(lang)).toBe(true);
      expect(refractor.highlight("x", lang).type).toBe("root");
    }
  });

  it("should tokenize network OS configuration snippets", async () => {
    const collectTokenClasses = (
      node: ReturnType<typeof refractor.highlight>["children"][number]
    ): string[] => {
      if (node.type !== "element") {
        return [];
      }
      const classes = Array.isArray(node.properties?.className)
        ? node.properties.className.map(String)
        : [];
      return [...classes, ...node.children.flatMap(collectTokenClasses)];
    };

    const samples: Array<{
      language: string;
      code: string;
      expectedTokens: string[];
    }> = [
      {
        language: "cisco-ios",
        code: [
          "! Core uplink interface",
          "interface GigabitEthernet0/0/1",
          " ip address 10.0.0.1 255.255.255.252",
          " no shutdown",
        ].join("\n"),
        expectedTokens: [
          "comment",
          "keyword",
          "class-name",
          "constant",
          "important",
        ],
      },
      {
        language: "routeros",
        code: [
          "# Configure WAN IP",
          "/ip address",
          'add address=192.168.88.1/24 interface=bridge comment="LAN"',
          ':local host "gw-1"',
          ":put $host",
        ].join("\n"),
        expectedTokens: [
          "comment",
          "class-name",
          "important",
          "attr-name",
          "constant",
          "string",
          "function",
          "variable",
        ],
      },
      {
        language: "junos",
        code: [
          "/* Uplink configuration */",
          "interfaces {",
          "  inactive: ge-0/0/0 {",
          "    unit 0 { family inet { address 10.1.0.1/30; } }",
          "  }",
          "}",
          "set protocols bgp group external peer-as 65001",
        ].join("\n"),
        expectedTokens: [
          "comment",
          "keyword",
          "directive",
          "class-name",
          "builtin",
          "constant",
          "important",
        ],
      },
      {
        language: "arista-eos",
        code: [
          "! Leaf spine link",
          "interface Ethernet1/1",
          " no switchport",
          " ip address 172.16.0.1/31",
        ].join("\n"),
        expectedTokens: [
          "comment",
          "keyword",
          "class-name",
          "important",
          "constant",
        ],
      },
      {
        language: "fortios",
        code: [
          "# WAN interface",
          "config system interface",
          ' edit "port1"',
          "  set ip 192.0.2.1 255.255.255.0",
          "  set status enable",
          " next",
          "end",
        ].join("\n"),
        expectedTokens: [
          "comment",
          "important",
          "keyword",
          "builtin",
          "string",
          "constant",
        ],
      },
      {
        language: "huawei-vrp",
        code: [
          "# Core router",
          "sysname Core-SW1",
          "interface GigabitEthernet0/0/1",
          " ip address 10.10.10.1 255.255.255.0",
          " undo shutdown",
        ].join("\n"),
        expectedTokens: [
          "comment",
          "keyword",
          "class-name",
          "constant",
          "important",
        ],
      },
      {
        language: "vyos",
        code: [
          "# Edge interface",
          "set interfaces ethernet eth0 address '198.51.100.1/24'",
          "commit",
        ].join("\n"),
        expectedTokens: [
          "comment",
          "important",
          "keyword",
          "builtin",
          "class-name",
          "string",
        ],
      },
    ];

    for (const { language, code, expectedTokens } of samples) {
      const entry = codeLanguages[language];
      expect(entry?.loader).toBeDefined();
      refractor.register(await entry.loader!());
      const root = refractor.highlight(code, entry.lang);
      const tokenClasses = Array.from(
        new Set(root.children.flatMap(collectTokenClasses))
      );
      for (const expected of expectedTokens) {
        expect({ language, tokenClasses }).toEqual({
          language,
          tokenClasses: expect.arrayContaining([expected]),
        });
      }
    }
  });
});

describe("getLabelForLanguage", () => {
  it("should return the correct human-readable label for a given language", () => {
    expect(getLabelForLanguage("javascript")).toBe("JavaScript");
    expect(getLabelForLanguage("mermaid")).toBe("Mermaid");
    expect(getLabelForLanguage("mermaidjs")).toBe("Mermaid");
    expect(getLabelForLanguage("xml")).toBe("XML");
    expect(getLabelForLanguage("diff")).toBe("Diff");
    expect(getLabelForLanguage("fortran")).toBe("Fortran");
    expect(getLabelForLanguage("cisco-ios")).toBe("Cisco IOS");
    expect(getLabelForLanguage("cisco")).toBe("Cisco IOS");
    expect(getLabelForLanguage("routeros")).toBe("MikroTik RouterOS");
    expect(getLabelForLanguage("mikrotik")).toBe("MikroTik RouterOS");
    expect(getLabelForLanguage("junos")).toBe("Juniper Junos");
    expect(getLabelForLanguage("arista-eos")).toBe("Arista EOS");
    expect(getLabelForLanguage("fortios")).toBe("FortiOS");
    expect(getLabelForLanguage("huawei-vrp")).toBe("Huawei VRP");
    expect(getLabelForLanguage("vyos")).toBe("VyOS");
    expect(getLabelForLanguage("unknown")).toBe("Plain text");
    expect(getLabelForLanguage("none")).toBe("Plain text");
    expect(getLabelForLanguage("")).toBe("Plain text");
  });
});

describe("setRecentlyUsedCodeLanguage", () => {
  beforeEach(() => {
    Storage.clear();
  });

  it("should remember the last selected code language", () => {
    setRecentlyUsedCodeLanguage("javascript");
    expect(getRecentlyUsedCodeLanguage()).toBe("javascript");
  });

  it("should not remember mermaid as the last selected code language", () => {
    setRecentlyUsedCodeLanguage("javascript");
    setRecentlyUsedCodeLanguage("mermaid");
    expect(getRecentlyUsedCodeLanguage()).toBe("javascript");
  });

  it("should not remember mermaidjs as the last selected code language", () => {
    setRecentlyUsedCodeLanguage("javascript");
    setRecentlyUsedCodeLanguage("mermaidjs");
    expect(getRecentlyUsedCodeLanguage()).toBe("javascript");
  });

  it("should ignore mermaid that was already persisted", () => {
    Storage.set("rme-code-language", "mermaid");
    expect(getRecentlyUsedCodeLanguage()).toBeUndefined();
  });
});

describe("getFrequentCodeLanguages", () => {
  beforeEach(() => {
    Storage.clear();
  });

  it("should exclude mermaid that was already persisted", () => {
    Storage.set("frequent-code-languages", {
      javascript: 3,
      mermaid: 5,
      mermaidjs: 2,
    });
    expect(getFrequentCodeLanguages()).toEqual(["javascript"]);
  });
});
