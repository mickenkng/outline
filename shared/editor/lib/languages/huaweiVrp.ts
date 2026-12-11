import type { Refractor, Syntax } from "refractor/core";
import { NETWORK_PATTERNS } from "./networkPatterns";

/**
 * Registers the Huawei VRP syntax grammar with Refractor.
 *
 * @param prism the Refractor instance to register the grammar on.
 */
const huaweiVrp: Syntax = function huaweiVrp(prism: Refractor) {
  prism.languages["huawei-vrp"] = {
    comment: {
      pattern: /(^|\n)[ \t]*#.*/,
      lookbehind: true,
      greedy: true,
    },
    string: {
      pattern: NETWORK_PATTERNS.doubleQuotedString,
      greedy: true,
    },
    "class-name": {
      pattern:
        /\b(?:(?:100|40|25|10)?GE|XGigabitEthernet|GigabitEthernet|Ethernet|Eth-Trunk|Vlanif|LoopBack|Tunnel|MEth|NULL|Bridge-if|Cellular|Serial)\d+(?:\/\d+)*(?:\.\d+)?\b/i,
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
        /(^|\s)(?:undo|shutdown|permit|deny|enable|disable|quit|return|commit|save)\b/i,
      lookbehind: true,
    },
    keyword: {
      pattern:
        /(^|\s)(?:sysname|system-view|interface|vlan|ip|ipv6|bgp|ospf|ospfv3|isis|rip|acl|rule|route-policy|ip-prefix|traffic|classifier|behavior|policy|aaa|user-interface|local-user|snmp-agent|ntp-service|info-center|stp|lldp|bfd|mpls|vrrp|dhcp|nat|ike|ipsec|display|reset|ping|tracert)\b/i,
      lookbehind: true,
    },
    builtin: {
      pattern:
        /\b(?:batch|vpn-instance|route-static|address|description|port|link-type|trunk|access|hybrid|default|allow-pass|pvid|eth-trunk|mode|lacp-static|peer|as-number|connect-interface|ipv4-family|ipv6-family|unicast|evpn|area|network|import-route|direct|static|route-distinguisher|vpn-target|export-extcommunity|import-extcommunity|if-match|apply|source|destination|tcp|udp|icmp|eq|gt|lt|range|vty|console|authentication-mode|protocol|inbound|outbound|service-type|privilege|level|password|cipher|simple|mtu|bandwidth|binding|cost|silent-interface)\b/i,
    },
    number: /\b\d+(?:\.\d+)?\b/,
    punctuation: /[/:.,()[\]{}]/,
  };
};

huaweiVrp.displayName = "huawei-vrp";
huaweiVrp.aliases = ["vrp"];

export default huaweiVrp;
