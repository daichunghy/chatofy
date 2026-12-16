/**
 * Evidence-rich PR body contract for ak-ship (#1195).
 * ak-review-pr validates these sections without inventing missing narrative.
 */

'use strict';

/** Stable section ids used by validators and skill docs. */
const REQUIRED_SECTIONS = [
  {
    id: 'end-to-end-summary',
    headingPatterns: [
      /^#{2,3}\s+End-to-end work summary\s*$/im,
      /^#{2,3}\s+Tóm tắt công việc end-to-end\s*$/im
    ]
  },
  {
    id: 'subagent-delegation',
    headingPatterns: [
      /^#{2,3}\s+Subagent delegation\s*$/im,
      /^#{2,3}\s+Ủy thác subagent\s*$/im
    ]
  },
  {
    id: 'technical-decisions',
    headingPatterns: [
      /^#{2,3}\s+Technical decisions\s*$/im,
      /^#{2,3}\s+Quyết định kỹ thuật\s*$/im
    ]
  },
  {
    id: 'deviations-from-plan',
    headingPatterns: [
      /^#{2,3}\s+Deviations from plan\s*$/im,
      /^#{2,3}\s+Lệch so với plan\s*$/im
    ]
  },
  {
    id: 'completion-evidence',
    headingPatterns: [
      /^#{2,3}\s+Completion evidence\s*$/im,
      /^#{2,3}\s+Bằng chứng hoàn thành\s*$/im
    ]
  },
  {
    id: 'checklist',
    headingPatterns: [/^#{2,3}\s+Checklist\s*$/im]
  },
  {
    id: 'human-actions-required',
    headingPatterns: [
      /^#{2,3}\s+Human actions required\s*$/im,
      /^#{2,3}\s+Việc cần người xử lý\s*$/im
    ]
  }
];

/**
 * Traceability sections retained from the previous ship template.
 * Missing these is Important for ship-authored PRs, Suggestion otherwise.
 */
const TRACEABILITY_SECTIONS = [
  {
    id: 'linked-issues',
    headingPatterns: [
      /^#{2,3}\s+Linked Issues\s*$/im,
      /^#{2,3}\s+Issues liên quan\s*$/im
    ]
  },
  {
    id: 'ship-mode',
    headingPatterns: [
      /^#{2,3}\s+Ship Mode\s*$/im,
      /^#{2,3}\s+Chế độ ship\s*$/im
    ]
  }
];

/**
 * Sections ak-ship's merge-risk step adds. They stay Suggestion-only so PR
 * bodies written before the step existed, or shipped with --skip-risk,
 * still validate.
 */
const RISK_SECTIONS = [
  {
    id: 'change-outline',
    headingPatterns: [
      /^#{2,3}\s+Change outline\s*$/im,
      /^#{2,3}\s+Phác thảo thay đổi\s*$/im
    ]
  },
  {
    id: 'merge-risk',
    headingPatterns: [
      /^#{2,3}\s+Merge risk\s*$/im,
      /^#{2,3}\s+Rủi ro merge\s*$/im
    ]
  }
];

/** Criterion labels stay English in every writing language. */
const MERGE_RISK_CRITERIA = [
  'Alignment',
  'Impact',
  'Verification',
  'Rollback cost',
  'Error detection'
];

// Optional list marker, then optional bold/italic around a label.
const ITEM_PREFIX = String.raw`^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+)?[*_]{0,2}`;
const LABEL_SUFFIX = String.raw`[*_]{0,2}[ \t]*:[ \t]*[*_]{0,2}[ \t]*`;
const NOT_ASSESSED_RE = new RegExp(`${ITEM_PREFIX}Not assessed${LABEL_SUFFIX}`, 'i');
const RATING_RE = new RegExp(
  `${ITEM_PREFIX}Rating${LABEL_SUFFIX}(low|medium|high)\\b`,
  'im'
);
// Scores and weights stay internal to the scorer; verdicts are the explanation.
// Heuristic: "score: 2", "weights = 1.5", or a rating-scale ratio such as
// "(2.4/5)" or "7/10". Other ratios ("422/503" status codes, dates) pass.
const SCORE_RE = /\b(?:score|weight)s?\b[*_]{0,2}\s*(?:of\s*)?[:=]?[*_]{0,2}\s*\d+(?:\.\d+)?(?![\d.]|\s*%)/i;
const RATIO_RE = /(?:^|[\s([])\d+(?:\.\d+)?\s*\/\s*(?:3|4|5|10|100)(?=$|[\s)\],.;:])/m;

const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

/**
 * Replace fenced code blocks so headings and labels inside them are ignored.
 * CommonMark closes a fence with the same character, at least as long as the
 * opener, and nothing but spaces after it; a fence left open runs to the end.
 * A backtick opener's info string may not contain a backtick.
 */
function withoutFences(text) {
  const out = [];
  let fence = null;
  for (const line of text.split('\n')) {
    if (fence) {
      const close = FENCE_CLOSE_RE.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) {
        fence = null;
      }
      continue;
    }
    const open = FENCE_OPEN_RE.exec(line);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fence = open[1];
      out.push('[code block]');
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

/** Text after the first matching heading, up to the next heading of level 1-3. */
function sectionBody(text, headingPatterns) {
  for (const re of headingPatterns) {
    const match = re.exec(text);
    if (!match) continue;
    const rest = text.slice(match.index + match[0].length);
    const next = rest.search(/^#{1,3}\s/m);
    return next >= 0 ? rest.slice(0, next) : rest;
  }
  return null;
}

/** Drop link targets, inline code and path:line tokens before the score check. */
function scrubReferences(text) {
  return text
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/`[^`\n]*`/g, '')
    .replace(/[\w.-]*[/.][\w./-]*:\d+(?:-\d+)?/g, '');
}

/** Shape problems in a present Merge risk section. */
function mergeRiskShapeProblems(sectionText) {
  const firstLine = sectionText.split('\n').find((l) => l.trim() !== '') || '';
  if (NOT_ASSESSED_RE.test(firstLine)) return [];
  const problems = [];
  if (!RATING_RE.test(sectionText)) {
    problems.push('no "Rating: low|medium|high" line');
  }
  for (const label of MERGE_RISK_CRITERIA) {
    const line = new RegExp(
      `${ITEM_PREFIX}${label}${LABEL_SUFFIX}(clear|watch|risk)\\b`,
      'im'
    );
    if (!line.test(sectionText)) {
      problems.push(`no "${label}: clear|watch|risk" verdict`);
    }
  }
  const scrubbed = scrubReferences(sectionText);
  if (SCORE_RE.test(scrubbed) || RATIO_RE.test(scrubbed)) {
    problems.push('prints a numeric score or weight');
  }
  return problems;
}
/**
 * @param {string} body
 * @param {{ requireTraceability?: boolean }} [options]
 * @returns {{
 *   ok: boolean,
 *   missingRequired: string[],
 *   missingTraceability: string[],
 *   missingRisk: string[],
 *   findings: Array<{ severity: 'Important'|'Suggestion', id: string, message: string }>
 * }}
 */
function validateShipPrBody(body, options = {}) {
  const text = typeof body === 'string' ? body : '';
  const requireTraceability = options.requireTraceability !== false;
  const missingRequired = [];
  const missingTraceability = [];
  const missingRisk = [];
  const findings = [];

  for (const section of REQUIRED_SECTIONS) {
    const present = section.headingPatterns.some((re) => re.test(text));
    if (!present) {
      missingRequired.push(section.id);
      findings.push({
        severity: 'Important',
        id: section.id,
        message: `Missing required PR body section: ${section.id}`
      });
    }
  }

  for (const section of TRACEABILITY_SECTIONS) {
    const present = section.headingPatterns.some((re) => re.test(text));
    if (!present) {
      missingTraceability.push(section.id);
      if (requireTraceability) {
        findings.push({
          severity: 'Suggestion',
          id: section.id,
          message: `Missing traceability section: ${section.id}`
        });
      }
    }
  }

  // Risk sections never change `ok`. Their findings are advisory and only
  // apply to ship-authored bodies (those with a Ship Mode section).
  const unfenced = withoutFences(text);
  const shipAuthored = TRACEABILITY_SECTIONS.find((s) => s.id === 'ship-mode')
    .headingPatterns.some((re) => re.test(unfenced));
  const reportRisk = requireTraceability && shipAuthored;
  for (const section of RISK_SECTIONS) {
    const bodyText = sectionBody(unfenced, section.headingPatterns);
    let problem = null;
    if (bodyText === null) {
      missingRisk.push(section.id);
      problem = `Missing ak-ship merge-risk section: ${section.id}`;
    } else if (bodyText.trim() === '') {
      problem = `Empty ak-ship merge-risk section: ${section.id}`;
    } else if (section.id === 'merge-risk') {
      const problems = mergeRiskShapeProblems(bodyText);
      if (problems.length > 0) {
        problem = `Merge risk section is incomplete: ${problems.join('; ')}`;
      }
    }
    if (problem && reportRisk) {
      findings.push({ severity: 'Suggestion', id: section.id, message: problem });
    }
  }

  const ok =
    missingRequired.length === 0 &&
    (!requireTraceability || missingTraceability.length === 0);

  if (requireTraceability) {
    for (const finding of findings) {
      if (
        finding.severity === 'Suggestion' &&
        (finding.id === 'linked-issues' || finding.id === 'ship-mode')
      ) {
        finding.severity = 'Important';
      }
    }
  }

  return {
    ok,
    missingRequired,
    missingTraceability,
    missingRisk,
    findings
  };
}

function main(argv = process.argv.slice(2)) {
  const fs = require('fs');
  const fileFlag = argv.indexOf('--file');
  const loose = argv.includes('--loose');
  let body = '';
  if (fileFlag >= 0 && argv[fileFlag + 1]) {
    body = fs.readFileSync(argv[fileFlag + 1], 'utf8');
  } else if (!process.stdin.isTTY) {
    body = fs.readFileSync(0, 'utf8');
  } else {
    process.stderr.write(
      'usage: pr-body-contract.cjs [--loose] --file <path> | <body on stdin>\n'
    );
    process.exit(2);
  }

  const result = validateShipPrBody(body, { requireTraceability: !loose });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.ok ? 0 : 1);
}

module.exports = {
  REQUIRED_SECTIONS,
  TRACEABILITY_SECTIONS,
  RISK_SECTIONS,
  MERGE_RISK_CRITERIA,
  validateShipPrBody
};

if (require.main === module) {
  main();
}
