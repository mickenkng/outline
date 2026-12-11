import type { Refractor, Syntax } from "refractor/core";
import { NETWORK_PATTERNS } from "./networkPatterns";

/**
 * Registers the Juniper Junos syntax grammar with Refractor, supporting both
 * hierarchical curly-brace configurations and flat `set`/`delete` CLI commands.
 *
 * @param prism the Refractor instance to register the grammar on.
 */
const junos: Syntax = function junos(prism: Refractor) {
  prism.languages.junos = {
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
      pattern: NETWORK_PATTERNS.doubleQuotedString,
      greedy: true,
    },
    // Junos annotations such as `inactive:`, `protect:`, `replace:`
    directive: {
      pattern: /(^|\s)(?:inactive|protect|replace|delete|rename):/i,
      lookbehind: true,
    },
    // Interface identifiers like ge-0/0/0, xe-1/0/1.100, et-0/0/0, ae0, irb.10, lo0.0, fxp0
    "class-name": {
      pattern:
        /\b(?:(?:ge|xe|et|fe|so|at|lt|vt|gr|ip|st|reth|fab|em|fxp|me|vme|bme|jsrv|irb|lo|ae|ps|si|sp|fti|cbp|pip|demux|pp|dl|lsi)-?\d+(?:\/\d+)*(?::\d+)?(?:\.\d+)?)\b/i,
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
        /(^|\s)(?:set|delete|activate|deactivate|annotate|insert|rename|replace|commit|rollback|accept|reject|discard|permit|deny|disable|enable)\b/i,
      lookbehind: true,
    },
    keyword: {
      pattern:
        /(^|\s)(?:system|chassis|interfaces|routing-options|protocols|policy-options|firewall|security|routing-instances|vlans|switch-options|bridge-domains|class-of-service|forwarding-options|snmp|services|groups|apply-groups|apply-groups-except|event-options|access|logical-systems|show|configure|edit|top|up|exit|compare|load|save)\b/i,
      lookbehind: true,
    },
    builtin: {
      pattern:
        /\b(?:unit|family|inet|inet6|ethernet-switching|mpls|iso|address|description|vlan-tagging|flexible-vlan-tagging|encapsulation|mtu|gigether-options|aggregated-ether-options|ether-options|bgp|ospf|ospf3|isis|ldp|rsvp|lldp|rstp|mstp|vrrp|bfd|evpn|vxlan|group|type|external|internal|neighbor|peer-as|local-as|local-address|import|export|autonomous-system|router-id|static|route|next-hop|qualified-next-hop|policy-statement|prefix-list|community|as-path|term|from|then|filter|zones|security-zone|policies|nat|source|destination|pool|rule-set|rule|match|host-name|domain-name|name-server|ntp|syslog|login|user|class|authentication|instance-type|vrf|virtual-router|route-distinguisher|vrf-target|interface|members|vlan-id|l3-interface|interface-mode|trunk|access)\b/i,
    },
    number: /\b\d+(?:\.\d+)?\b/,
    punctuation: /[{}[\];:,()]/,
  };
};

junos.displayName = "junos";
junos.aliases = ["juniper"];

export default junos;
