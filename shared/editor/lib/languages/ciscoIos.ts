import type { Refractor, Syntax } from "refractor/core";
import { NETWORK_PATTERNS } from "./networkPatterns";

/**
 * Registers the Cisco IOS / IOS-XE / NX-OS syntax grammar with Refractor.
 *
 * @param prism the Refractor instance to register the grammar on.
 */
const ciscoIos: Syntax = function ciscoIos(prism: Refractor) {
  prism.languages["cisco-ios"] = {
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
      // Interface identifiers such as GigabitEthernet0/0/1.100, Loopback0, Port-channel1, Vlan10
      pattern:
        /\b(?:(?:Ten|TwentyFive|Forty|Hundred)?GigabitEthernet|FastEthernet|Ethernet|Serial|Loopback|Tunnel|Vlan|Port-channel|BDI|Nve|MgmtEth|Management|Dialer|Virtual-Template|Async|Null|Gi|Fa|Te|Hu|Eth?|Lo|Po|Tu|Vl)\d+(?:\/\d+)*(?:\.\d+)?(?::\d+)?\b/i,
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
      // Negation and administrative state / ACL actions
      pattern:
        /(^|\s)(?:no|shutdown|permit|deny|drop|reject|remark|enable|disable)\b/i,
      lookbehind: true,
    },
    keyword: {
      // Top-level sections and core IOS configuration commands
      pattern:
        /(^|\s)(?:hostname|version|service|interface|router|ip|ipv6|vlan|vrf|spanning-tree|switchport|channel-group|access-list|ip access-list|route-map|prefix-list|class-map|policy-map|service-policy|line|username|aaa|crypto|ntp|snmp-server|logging|banner|boot|license|clock|redundancy|standby|hsrp|vrrp|bfd|mpls|lldp|cdp|tacacs|radius|archive|event|track|sla|end|exit|configure|show|write|copy|clear|debug|reload|ping|traceroute)\b/i,
      lookbehind: true,
    },
    builtin: {
      // Protocol and sub-command keywords
      pattern:
        /\b(?:bgp|ospf|ospfv3|eigrp|isis|rip|static|connected|redistribute|neighbor|network|remote-as|address-family|unicast|multicast|evpn|vpnv4|vpnv6|area|passive-interface|default-information|originate|route|helper-address|nat|inside|outside|access-group|encapsulation|dot1q|trunk|access|allowed|native|mode|active|passive|desirable|auto|description|bandwidth|mtu|duplex|speed|vty|con|aux|transport|input|output|login|local|secret|password|privilege|community|extended|standard|any|host|eq|neq|gt|lt|range|established|log|tcp|udp|icmp|gre|esp|ahp|match|set|metric|weight|local-preference|as-path|next-hop|source|destination|update-source|ebgp-multihop|timers|keepalive|holdtime|graceful-restart)\b/i,
    },
    number: /\b\d+(?:\.\d+)?\b/,
    punctuation: /[/:.,()[\]{}]/,
  };
};

ciscoIos.displayName = "cisco-ios";
ciscoIos.aliases = ["cisco", "ios"];

export default ciscoIos;
