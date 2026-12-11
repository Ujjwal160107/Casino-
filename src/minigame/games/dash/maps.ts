// City maps for delivery dash. `#` is a building, `.` is road, `S` is the
// depot where the scooter starts. Cars drive the rows that are road end to end.

export interface DashMap { id: string; rows: string[] }

export const DASH_MAPS: DashMap[] = [
  {
    id: "blocks",
    rows: [
      "#########",
      "S........",
      "#.##.##.#",
      ".........",
      "#.##.##.#",
      ".........",
      "#########",
    ],
  },
  {
    id: "canal",
    rows: [
      ".........",
      ".#.###.#.",
      "S........",
      "###.#.###",
      ".........",
      ".#.###.#.",
      ".........",
    ],
  },
  {
    id: "market",
    rows: [
      "S........",
      ".##.#.##.",
      ".##.#.##.",
      ".........",
      ".#.###.#.",
      ".#.....#.",
      ".........",
    ],
  },
  {
    id: "harbor",
    rows: [
      "##.....##",
      "S........",
      ".#.#.#.#.",
      ".........",
      ".#.#.#.#.",
      ".........",
      "##.....##",
    ],
  },
];
