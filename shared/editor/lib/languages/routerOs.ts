import type { Refractor, Syntax } from "refractor/core";
import { NETWORK_PATTERNS } from "./networkPatterns";

/**
 * Registers the MikroTik RouterOS (ROS) syntax grammar with Refractor.
 *
 * @param prism the Refractor instance to register the grammar on.
 */
const routerOs: Syntax = function routerOs(prism: Refractor) {
  prism.languages.routeros = {
    comment: {
      pattern: /(^|\n)[ \t]*#.*/,
      lookbehind: true,
      greedy: true,
    },
    string: {
      pattern: NETWORK_PATTERNS.doubleQuotedString,
      greedy: true,
    },
    // Menu path headers like `/ip firewall filter`, `/interface bridge port`
    "class-name": {
      pattern: /(^|\n)[ \t]*\/[a-z0-9-]+(?:[ \t]+[a-z0-9-]+)*/i,
      lookbehind: true,
    },
    // Scripting commands prefixed with a colon (`:local`, `:if`, `:for`, `:put`)
    function: {
      pattern:
        /(^|[\s([;{]):(?:local|global|set|if|for|foreach|while|do|on-error|error|return|put|log|delay|execute|find|pick|len|typeof|tonum|tostr|toip|toip6|totime|tobool|toarray|resolve|parse|nothing|beep|environment|terminal|convert|serialize|deserialize|retry|range)\b/i,
      lookbehind: true,
    },
    variable: /\$(?:\{[a-zA-Z0-9_-]+\}|[a-zA-Z0-9_-]+)/,
    // Key in key=value parameter assignments
    "attr-name": {
      pattern: /(^|[\s([])[a-z][a-z0-9-]*(?==)/i,
      lookbehind: true,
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
    boolean: /\b(?:yes|no|true|false)\b/i,
    important: {
      pattern:
        /(^|\s)(?:add|set|remove|enable|disable|unset|reset|move|comment)\b/i,
      lookbehind: true,
    },
    keyword: {
      pattern:
        /\b(?:print|export|import|find|get|monitor|edit|detail|where|from|in|and|or|not|do|else|step|to|accept|drop|reject|fasttrack-connection|masquerade|src-nat|dst-nat|jump|return|passthrough|tarpit)\b/i,
    },
    number: /\b\d+(?:[smhdwkMG]|(?:\.\d+))?\b/,
    operator: /==|!=|<=|>=|&&|\|\||[~=!<>+\-*/.]/,
    punctuation: /[[\]{}(),;\\]/,
  };
};

routerOs.displayName = "routeros";
routerOs.aliases = ["mikrotik", "ros"];

export default routerOs;
