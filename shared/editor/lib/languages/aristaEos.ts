import type { Refractor, Syntax } from "refractor/core";
import { NETWORK_PATTERNS } from "./networkPatterns";

/**
 * Registers the Arista EOS syntax grammar with Refractor.
 *
 * @param prism the Refractor instance to register the grammar on.
 */
const aristaEos: Syntax = function aristaEos(prism: Refractor) {
  prism.languages["arista-eos"] = {
    comment: {
      pattern: /(^|\n)[ \t]*!.*/,
      lookbehind: true,
      greedy: true,
    },
    string: {
      pattern: NETWORK_PATTERNS.doubleQuotedString,
      greedy: true,
    },
    "class-name": {
      pattern:
        /\b(?:Ethernet|Management|Port-Channel|Loopback|Vlan|Vxlan|Tunnel|Null|Et|Ma|Po|Lo|Vl|Vx)\d+(?:\/\d+)*(?:\.\d+)?\b/i,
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
        /(^|\s)(?:no|default|shutdown|permit|deny|drop|remark|enable|disable)\b/i,
      lookbehind: true,
    },
    keyword: {
      pattern:
        /(^|\s)(?:hostname|transceiver|service|daemon|management|interface|router|ip|ipv6|vlan|vrf|mlag|spanning-tree|switchport|channel-group|access-list|route-map|prefix-list|community-list|policy-map|class-map|username|aaa|ntp|snmp-server|logging|banner|clock|lldp|bfd|mpls|evpn|vxlan|monitor|alias|event-handler|schedule|hardware|end|exit|configure|show|write|copy|clear)\b/i,
      lookbehind: true,
    },
    builtin: {
      pattern:
        /\b(?:bgp|ospf|ospfv3|isis|multicast|general|api|http-commands|ssh|gnmi|security|ssl|profile|configuration|peer-link|peer-address|domain-id|local-interface|reload-delay|vni|vtep|flood|vrf|rd|route-target|redistribute|neighbor|network|remote-as|address-family|maximum-routes|peer-group|update-source|ebgp-multihop|send-community|next-hop-self|description|mtu|speed|forced|trunk|access|allowed|native|mode|active|passive|fallback|lacp|varp|virtual-router|mac-address|any|host|tcp|udp|icmp|eq|neq|gt|lt|range|match|set)\b/i,
    },
    number: /\b\d+(?:\.\d+)?\b/,
    punctuation: /[/:.,()[\]{}]/,
  };
};

aristaEos.displayName = "arista-eos";
aristaEos.aliases = ["eos"];

export default aristaEos;
