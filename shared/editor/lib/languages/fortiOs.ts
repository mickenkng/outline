import type { Refractor, Syntax } from "refractor/core";
import { NETWORK_PATTERNS } from "./networkPatterns";

/**
 * Registers the Fortinet FortiOS syntax grammar with Refractor.
 *
 * @param prism the Refractor instance to register the grammar on.
 */
const fortiOs: Syntax = function fortiOs(prism: Refractor) {
  prism.languages.fortios = {
    comment: {
      pattern: /(^|\n)[ \t]*#.*/,
      lookbehind: true,
      greedy: true,
    },
    string: {
      pattern: NETWORK_PATTERNS.doubleQuotedString,
      greedy: true,
    },
    constant: [
      {
        pattern: NETWORK_PATTERNS.macAddress,
      },
      {
        pattern: NETWORK_PATTERNS.ipv4,
      },
      {
        pattern: NETWORK_PATTERNS.ipv6,
        lookbehind: true,
      },
    ],
    important: {
      pattern:
        /(^|\s)(?:config|edit|next|end|set|unset|append|unselect|delete|purge|abort|accept|deny|enable|disable)\b/i,
      lookbehind: true,
    },
    keyword: {
      pattern:
        /\b(?:system|firewall|router|vpn|user|log|switch-controller|wireless-controller|webfilter|ips|antivirus|application|certificate|dnsfilter|dlp|emailfilter|icap|waf|wanopt|vdom|global|show|get|diagnose|execute|tree)\b/i,
    },
    builtin: {
      pattern:
        /\b(?:interface|zone|address|addrgrp|service|policy|vip|ippool|schedule|shaper|sniffer|static|bgp|ospf|ospf6|isis|rip|prefix-list|route-map|aspath-list|community-list|ipsec|phase1-interface|phase2-interface|ssl|settings|admin|dns|ntp|ha|central-management|sdwan|virtual-wan-link|srcintf|dstintf|srcaddr|dstaddr|action|nat|logtraffic|comments|status|type|vdom|ip|subnet|gateway|device|distance|priority|allowaccess|alias|role|vlanid|mode|vrf)\b/i,
    },
    boolean: /\b(?:enable|disable|true|false|yes|no|all|none)\b/i,
    number: /\b\d+(?:\.\d+)?\b/,
    punctuation: /[/:.,()[\]{}]/,
  };
};

fortiOs.displayName = "fortios";
fortiOs.aliases = ["fortigate"];

export default fortiOs;
