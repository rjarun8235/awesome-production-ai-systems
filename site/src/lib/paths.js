// Reading orders by goal. Each step says why the guide is on the path.
export const PATHS = [
  {
    id: "rag",
    title: "I am building search or Q&A over documents",
    steps: [["01", "Find the right passage, or say that it is not there"], ["05", "Prove that a change made it better"], ["08", "Turn corrections into better answers"]],
  },
  {
    id: "agent",
    title: "I am building an agent that takes actions",
    steps: [["02", "Survive a crash without acting twice"], ["06", "Keep untrusted text away from your tools"], ["07", "See what it did, step by step"], ["03", "Add more agents only if one is not enough"]],
  },
  {
    id: "cost",
    title: "It is too slow or too expensive",
    steps: [["09", "Find the tokens you pay for twice"], ["04", "Route, cache and cap in one place"], ["11", "Work out when your own GPUs pay off"]],
  },
  {
    id: "launch",
    title: "We launch soon",
    steps: [["05", "Block the bad release"], ["06", "Limit what an attack can reach"], ["04", "Have a second provider ready"], ["07", "Find out before your customers do"], ["12", "Know who does what at 3 AM"]],
  },
  {
    id: "voice",
    title: "I am building a voice agent",
    steps: [["10", "Keep the pause short and stop when interrupted"], ["09", "Cut the time to the first word"], ["02", "Let it do things safely while it talks"]],
  },
];
