// Words one letter apart that people do mix up: typing one for the other is a mistake, not a typo.
// Written without accents, as answers are compared (see normalize in judge.js). Pairs that differ in
// their first letter aren't here: those never count as a typo.
const PAIRS = `
advice advise, device devise, desert dessert, through though, though thought, through thorough, breath breathe,
clothes cloths, moral morale, human humane, statue statute, stationary stationery, complement compliment,
prescribe proscribe, later latter, latter letter, letter litter, further farther, marital martial, casual causal,
county country, contact contract, carton cartoon, collage college, compete complete, decent descent,
immoral immortal, message massage, planed planned, recent resent, summary summery, widow window, winner winter,
wander wonder, lessen lesson, lighting lightning, diner dinner, trial trail, sweat sweet, chef chief,
hombre hambre, cansado casado, pecado pescado, cabello caballo, contar cantar, puerto puerta, cuento cuenta,
kirche kirsche, schiessen schliessen, stehen stehlen, stehen sehen, bieten bitten, lehren leeren,
poisson poison, cheveux chevaux, cappello capello,
wstawac wstawiac
`;
const pairs = new Set(PAIRS.split(",").map((pair) => pair.trim().split(/\s+/).sort().join(" ")));

export const confused = (a, b) => pairs.has([a, b].sort().join(" "));
