// Built-in exercise library: picked from when adding an exercise, copied into the program.
// [name, category, primary muscles, secondary muscles, lift whose max it is based on]
export const LIBRARY = [
  ["Squat", "main", ["Quads", "Glutes"], ["Adductors", "Lower back"], "Squat"],
  ["Paused squat", "variation", ["Quads", "Glutes"], ["Adductors"], "Squat"],
  ["Front squat", "variation", ["Quads"], ["Glutes", "Upper back"], "Squat"],
  ["Box squat", "variation", ["Quads", "Glutes"], ["Adductors"], "Squat"],
  ["Bench press", "main", ["Chest", "Triceps"], ["Front delts"], "Bench press"],
  ["Paused bench", "variation", ["Chest", "Triceps"], ["Front delts"], "Bench press"],
  ["Close-grip bench", "variation", ["Triceps", "Chest"], ["Front delts"], "Bench press"],
  ["Larsen press", "variation", ["Chest", "Triceps"], ["Front delts"], "Bench press"],
  ["Spoto press", "variation", ["Chest", "Triceps"], ["Front delts"], "Bench press"],
  ["Deadlift", "main", ["Hamstrings", "Glutes", "Lower back"], ["Upper back", "Traps", "Forearms"], "Deadlift"],
  ["Paused deadlift", "variation", ["Hamstrings", "Glutes", "Lower back"], ["Upper back"], "Deadlift"],
  ["Deficit deadlift", "variation", ["Hamstrings", "Glutes", "Lower back"], ["Quads"], "Deadlift"],
  ["Romanian deadlift", "compound", ["Hamstrings", "Glutes"], ["Lower back"], "Deadlift"],
  ["Overhead press", "compound", ["Front delts", "Triceps"], ["Side delts", "Upper back"], null],
  ["Incline dumbbell press", "compound", ["Chest", "Front delts"], ["Triceps"], null],
  ["Dumbbell bench press", "compound", ["Chest", "Triceps"], ["Front delts"], null],
  ["Machine chest press", "compound", ["Chest", "Triceps"], ["Front delts"], null],
  ["Weighted dips", "compound", ["Chest", "Triceps"], ["Front delts"], null],
  ["Cable fly", "isolation", ["Chest"], [], null],
  ["Pec deck", "isolation", ["Chest"], [], null],
  ["Pull-up", "compound", ["Lats"], ["Biceps", "Upper back"], null],
  ["Weighted pull-up", "compound", ["Lats"], ["Biceps", "Upper back"], null],
  ["Lat pulldown", "compound", ["Lats"], ["Biceps"], null],
  ["Barbell row", "compound", ["Upper back", "Lats"], ["Biceps", "Rear delts"], null],
  ["Pendlay row", "compound", ["Upper back", "Lats"], ["Biceps", "Lower back"], null],
  ["Chest-supported row", "compound", ["Upper back", "Lats"], ["Rear delts", "Biceps"], null],
  ["Seated cable row", "compound", ["Upper back", "Lats"], ["Biceps"], null],
  ["Face pull", "isolation", ["Rear delts"], ["Upper back"], null],
  ["Reverse pec deck", "isolation", ["Rear delts"], ["Upper back"], null],
  ["Lateral raise", "isolation", ["Side delts"], [], null],
  ["Cable lateral raise", "isolation", ["Side delts"], [], null],
  ["Shrug", "isolation", ["Traps"], [], null],
  ["Leg press", "compound", ["Quads"], ["Glutes"], null],
  ["Hack squat", "compound", ["Quads"], ["Glutes"], null],
  ["Bulgarian split squat", "compound", ["Quads", "Glutes"], ["Adductors"], null],
  ["Walking lunge", "compound", ["Quads", "Glutes"], ["Adductors"], null],
  ["Leg extension", "isolation", ["Quads"], [], null],
  ["Lying leg curl", "isolation", ["Hamstrings"], [], null],
  ["Seated leg curl", "isolation", ["Hamstrings"], [], null],
  ["Hip thrust", "compound", ["Glutes"], ["Hamstrings"], null],
  ["Back extension", "isolation", ["Lower back", "Glutes"], ["Hamstrings"], null],
  ["Adductor machine", "isolation", ["Adductors"], [], null],
  ["Standing calf raise", "isolation", ["Calves"], [], null],
  ["Seated calf raise", "isolation", ["Calves"], [], null],
  ["Dumbbell curl", "isolation", ["Biceps"], ["Forearms"], null],
  ["Hammer curl", "isolation", ["Biceps", "Forearms"], [], null],
  ["EZ-bar curl", "isolation", ["Biceps"], [], null],
  ["Triceps pressdown", "isolation", ["Triceps"], [], null],
  ["Overhead triceps extension", "isolation", ["Triceps"], [], null],
  ["Skull crusher", "isolation", ["Triceps"], [], null],
  ["Hanging leg raise", "isolation", ["Core"], [], null],
  ["Cable crunch", "isolation", ["Core"], [], null],
  ["Ab wheel", "isolation", ["Core"], [], null],
].map(([name, category, muscles, secondary, lift]) => ({ name, category, muscles, secondary, lift }));

/** Copy a library entry into the program (or return the existing exercise with that name). */
export function addFromLibrary(program, name, makeId) {
  const existing = program.exercises.find((e) => e.name.toLowerCase() === name.toLowerCase());
  if (existing) return existing.id;
  const item = LIBRARY.find((x) => x.name === name);
  const liftId = item?.lift ? program.lifts.find((l) => l.name === item.lift)?.id ?? null : null;
  const id = makeId();
  program.exercises.push({ id, name, liftId, category: item?.category ?? "accessory",
    muscles: [...(item?.muscles ?? [])], secondary: [...(item?.secondary ?? [])] });
  return id;
}
