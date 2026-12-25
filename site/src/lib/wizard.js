// Scoring for the decision wizard. Questions and points come from docs/00-decision-matrix.md.

export const OPTION_DETAILS = {
  Prompting: { cost: ["Prompt, small model", "Prompt, mid-size model"], exit: "Prompting", guide: "09-latency-and-cost-engineering", verb: "Start with a prompt" },
  RAG: { cost: ["RAG with reranker"], exit: "RAG", guide: "01-production-rag", verb: "Start with RAG" },
  "Fine-tuning": { cost: ["Fine-tuned small model"], exit: "Any", guide: "08-data-flywheels", verb: "Start with fine-tuning" },
  "Single agent": { cost: ["Tool agent, 8 steps"], exit: "Single agent", guide: "02-agentic-workflows", verb: "Start with a single agent" },
  "Multi-agent": { cost: ["Multi-agent, one lead and three workers"], exit: "Any", guide: "03-multi-agent-orchestration", verb: "Start with multi-agent" },
};

// The worked examples from the decision matrix, as indexes of the questions answered with yes.
export const EXAMPLES = [
  { name: "Internal policy assistant", yes: [0, 1], expect: "RAG" },
  { name: "Ticket routing", yes: [2, 3, 6], expect: "Fine-tuning" },
  { name: "Refund assistant", yes: [0, 4], expect: "Single agent" },
  { name: "Market research brief", yes: [0, 1, 4, 5], expect: "Multi-agent" },
];

export const NO_EVAL_QUESTION = 7;

/** answers: one of true, false or null per question. */
export function score(decision, answers) {
  const totals = decision.options.map((name, col) => ({
    name,
    col,
    points: decision.questions.reduce((sum, q, i) => sum + (answers[i] ? q.points[col] : 0), 0),
  }));
  // Sort is stable, so a tie goes to the simpler option, which is listed first.
  const ranked = [...totals].sort((a, b) => b.points - a.points);
  const best = ranked[0];
  const reasons = decision.questions
    .map((q, i) => ({ text: q.text, points: answers[i] ? q.points[best.col] : 0 }))
    .filter((r) => r.points !== 0)
    .sort((a, b) => b.points - a.points);
  return {
    totals,
    best,
    reasons,
    tiedWith: ranked.slice(1).filter((o) => o.points === best.points).map((o) => o.name),
    answered: answers.filter((a) => a !== null).length,
    noEval: answers[NO_EVAL_QUESTION] === true,
  };
}
