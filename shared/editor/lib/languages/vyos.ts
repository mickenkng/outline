import type { Refractor, Syntax } from "refractor/core";
import { NETWORK_PATTERNS } from "./networkPatterns";

/**
 * Registers the VyOS syntax grammar with Refractor, supporting both
 * `set`/`delete` CLI commands and hierarchical `{ ... }` configurations.
 *
 * @param prism the Refractor instance to register the grammar on.
 */
const vyos: Syntax = function vyos(prism: Refractor) {
  prism.languages.vyos = {
    comment: [
      {
        pattern: /\/\*[\s\S]*?\*\//,
        greedy: true,
      },
      {
        pattern: /(^|\s)#.*/,
        lookbehind: true,
        greedy: true,
      },
    ],
    string: {
      pattern: new RegExp(
        `${NETWORK_PATTERNS.doubleQuotedString.source}|${NETWORK_PATTERNS.singleQuotedString.source}`
      ),
      greedy: true,
    },
    "class-name": {
      pattern:
        /\b(?:eth|bond|br|dum|lo|wg|tun|vti|vxlan|pppoe|vtun|gnv|macsec|ifb)\d+(?:\.\d+)?\b/i,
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
        /(^|\s)(?:set|delete|commit|commit-confirm|save|discard|rollback|accept|drop|reject|disable|enable)\b/i,
      lookbehind: true,
    },
    keyword: {
      pattern:
        /(^|\s)(?:interfaces|protocols|firewall|nat|nat66|service|system|vpn|policy|vrf|high-availability|load-balancing|pki|qos|traffic-policy|container|configure|show|compare|edit|top|up|exit|run|load|merge)\b/i,
      lookbehind: true,
    },
    builtin: {
      pattern:
        /\b(?:ethernet|bridge|bonding|dummy|loopback|wireguard|tunnel|vxlan|vif|address|description|mtu|hw-id|vrf|bgp|ospf|ospfv3|isis|rip|static|route|route6|next-hop|blackhole|neighbor|remote-as|address-family|ipv4-unicast|ipv6-unicast|system-as|parameters|router-id|redistribute|connected|area|network|passive-interface|ipv4|ipv6|input|output|forward|name|default-action|rule|action|source|destination|port|protocol|state|established|related|invalid|group|network-group|address-group|port-group|translation|outbound-interface|inbound-interface|masquerade|ssh|ntp|dhcp-server|dns|snmp|lldp|ipsec|host-name|domain-name|name-server|login|user|authentication|syslog|time-zone|prefix-list|route-map|as-path-list|community-list|peer|preshared-key|allowed-ips|endpoint|private-key|public-key)\b/i,
    },
    number: /\b\d+(?:\.\d+)?\b/,
    punctuation: /[{}[\];:,()]/,
  };
};

vyos.displayName = "vyos";
vyos.aliases = [];

export default vyos;
