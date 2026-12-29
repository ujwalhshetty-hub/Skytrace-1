// src/lib/extendedCatalog.ts
// 48 iconic NGC, IC & Caldwell deep-sky showpieces (J2000 coordinates, real magnitudes & angular sizes)
// plus additional bright stars for wide-field blind plate solving.

export interface ExtendedDsoEntry {
  id: string;
  mNum: number;
  ngc: string;
  name: string;
  category: 'Galaxy' | 'Nebula' | 'Cluster';
  objectType: string;
  raHours: number;
  decDeg: number;
  magnitude: number;
  angularSize: string;
  majorArcmin: number;
  minorArcmin: number;
  constellation: string;
  distanceLabel: string;
  summary: string;
}

type RawDso = [
  string, // ngc/ic
  string, // name
  'Galaxy' | 'Nebula' | 'Cluster',
  string, // objectType
  number, // raHours
  number, // decDeg
  number, // magnitude
  number, // majorArcmin
  number, // minorArcmin
  string, // constellation
  string, // distance
  string, // summary
];

const RAW_EXTENDED: RawDso[] = [
  ['NGC 104', '47 Tucanae (C106)', 'Cluster', 'Globular Cluster', 0.402, -72.081, 4.1, 31, 31, 'Tucana', '14,500 ly', 'Second-brightest globular cluster in the sky with a dense, blazing core near the SMC.'],
  ['NGC 253', 'Sculptor Galaxy (C65)', 'Galaxy', 'Intermediate Spiral Galaxy', 0.792, -25.288, 7.2, 27, 7, 'Sculptor', '11.4 Mly', 'Bright, dusty starburst spiral galaxy gleaming near the south galactic pole.'],
  ['NGC 281', 'Pacman Nebula (IC 11)', 'Nebula', 'Emission Nebula', 0.88, 56.63, 7.4, 35, 30, 'Cassiopeia', '9,200 ly', 'Glowing H II emission region carved by a dark dust lane and Bok globules.'],
  ['IC 63', 'Ghost of Cassiopeia', 'Nebula', 'Reflection / Emission Nebula', 0.992, 60.88, 10.0, 10, 3, 'Cassiopeia', '550 ly', 'Ethereal nebula sculpted and ionized by ultraviolet radiation from nearby Gamma Cassiopeiae.'],
  ['NGC 869', 'Double Cluster — h Persei (C14)', 'Cluster', 'Open Cluster', 2.317, 57.133, 3.7, 30, 30, 'Perseus', '7,500 ly', 'Dazzling pair of twin young open clusters best framed together at low magnification.'],
  ['NGC 884', 'Double Cluster — χ Persei (C14)', 'Cluster', 'Open Cluster', 2.374, 57.15, 3.8, 30, 30, 'Perseus', '7,500 ly', 'Eastern companion of the Perseus Double Cluster, rich in blue supergiants and ruby stars.'],
  ['NGC 891', 'Silver Sliver Galaxy (C23)', 'Galaxy', 'Edge-On Spiral Galaxy', 2.376, 42.349, 10.0, 13.5, 2.5, 'Andromeda', '27 Mly', 'Textbook edge-on spiral bisected by a razor-sharp dark equatorial dust lane.'],
  ['IC 1805', 'Heart Nebula (Sh2-190)', 'Nebula', 'Emission Nebula', 2.545, 61.45, 6.5, 150, 150, 'Cassiopeia', '7,500 ly', 'Vast glowing hydrogen emission nebula spanning 2.5° across northern Cassiopeia.'],
  ['IC 1848', 'Soul Nebula (Westerhout 5)', 'Nebula', 'Emission Nebula', 2.855, 60.43, 6.5, 150, 75, 'Cassiopeia', '6,500 ly', 'Star-forming emission complex neighboring the Heart Nebula in the Perseus arm.'],
  ['NGC 1499', 'California Nebula (Sh2-220)', 'Nebula', 'Emission Nebula', 4.053, 36.42, 6.0, 145, 40, 'Perseus', '1,000 ly', 'Long ribbon of H-alpha emission illuminated by the runaway star Xi Persei.'],
  ['IC 2118', 'Witch Head Nebula', 'Nebula', 'Reflection Nebula', 5.033, -7.23, 13.0, 180, 60, 'Eridanus', '900 ly', 'Faint blue dusty reflection nebula lit by nearby supergiant Rigel in Orion.'],
  ['IC 405', 'Flaming Star Nebula (C31)', 'Nebula', 'Emission / Reflection Nebula', 5.272, 34.41, 6.0, 37, 19, 'Auriga', '1,500 ly', 'Mixed red emission and blue reflection wisps around runaway star AE Aurigae.'],
  ['IC 410', 'Tadpoles Nebula (NGC 1893)', 'Nebula', 'Emission Nebula', 5.379, 33.42, 7.5, 40, 30, 'Auriga', '12,000 ly', 'Dusty H II region containing two bright, sculpted tadpole-shaped gas pillars.'],
  ['IC 434', 'Horsehead Nebula (Barnard 33)', 'Nebula', 'Dark / Emission Nebula', 5.683, -2.458, 6.8, 60, 10, 'Orion', '1,375 ly', 'Iconic dark silhouette carved against the glowing crimson wall of IC 434 near Alnitak.'],
  ['NGC 2024', 'Flame Nebula (Sh2-277)', 'Nebula', 'Emission Nebula', 5.695, -1.85, 7.0, 30, 30, 'Orion', '1,350 ly', 'Bright dusty emission nebula laced with dark lanes just east of Orion’s belt star Alnitak.'],
  ['NGC 2070', 'Tarantula Nebula (C103)', 'Nebula', 'Starburst H II Region', 5.644, -69.1, 4.8, 40, 25, 'Dorado', '160,000 ly', 'Most luminous star-forming region in the Local Group, inside the Large Magellanic Cloud.'],
  ['NGC 2174', 'Monkey Head Nebula', 'Nebula', 'Emission Nebula', 6.161, 20.5, 6.8, 40, 30, 'Orion', '6,400 ly', 'Glowing H II complex rich in golden dust pillars and embedded young stars.'],
  ['NGC 2237', 'Rosette Nebula (C49)', 'Nebula', 'Emission Nebula', 6.533, 4.95, 5.5, 80, 80, 'Monoceros', '5,200 ly', 'Symmetrical wreath of glowing hydrogen gas hollowed out by central cluster NGC 2244.'],
  ['NGC 2264', 'Christmas Tree & Cone Nebula', 'Nebula', 'Cluster & Emission Nebula', 6.685, 9.895, 3.9, 60, 30, 'Monoceros', '2,500 ly', 'Bright triangular star cluster surrounded by the Fox Fur and dark Cone Nebula.'],
  ['IC 2177', 'Seagull Nebula', 'Nebula', 'Emission / Reflection Nebula', 7.072, -10.7, 7.0, 120, 40, 'Monoceros', '3,650 ly', 'Sweeping 2-degree arc of glowing ionized gas resembling a soaring gull.'],
  ['NGC 2359', 'Thor’s Helmet Nebula', 'Nebula', 'Wolf-Rayet Bubble Nebula', 7.309, -13.27, 11.4, 8, 6, 'Canis Major', '11,960 ly', 'Intricate blue-green cosmic bubble blown by an extraordinarily hot Wolf-Rayet star.'],
  ['NGC 2392', 'Eskimo / Clownface Nebula (C39)', 'Nebula', 'Planetary Nebula', 7.486, 20.912, 9.1, 0.8, 0.8, 'Gemini', '6,500 ly', 'Bright double-shelled planetary nebula easily showing blue-green color at high power.'],
  ['NGC 3115', 'Spindle Galaxy (C53)', 'Galaxy', 'Lenticular Galaxy', 10.087, -7.719, 8.9, 7.2, 2.5, 'Sextans', '31.6 Mly', 'Luminous edge-on lenticular galaxy hosting a billion-solar-mass central black hole.'],
  ['NGC 3242', 'Ghost of Jupiter (C59)', 'Nebula', 'Planetary Nebula', 10.413, -18.642, 7.7, 1.0, 0.8, 'Hydra', '4,800 ly', 'Vivid turquoise planetary nebula roughly matching Jupiter’s apparent disk diameter.'],
  ['NGC 3372', 'Carina Nebula (C92)', 'Nebula', 'Diffuse Emission Nebula', 10.751, -59.867, 1.0, 120, 120, 'Carina', '8,500 ly', 'Towering naked-eye southern nebula housing Eta Carinae and the Mystic Mountain pillars.'],
  ['NGC 3628', 'Hamburger Galaxy (Leo Triplet)', 'Galaxy', 'Unbarred Spiral Galaxy', 11.338, 13.59, 9.5, 15, 3.6, 'Leo', '35 Mly', 'Edge-on spiral completing the famous Leo Triplet alongside M65 and M66.'],
  ['IC 2944', 'Running Chicken Nebula (C100)', 'Nebula', 'Emission Nebula', 11.639, -63.37, 4.5, 75, 50, 'Centaurus', '6,500 ly', 'Bright southern emission nebula dotted with dark, crisp Thackeray globules.'],
  ['NGC 4565', 'Needle Galaxy (C38)', 'Galaxy', 'Edge-On Spiral Galaxy', 12.606, 25.987, 9.6, 15.8, 2.1, 'Coma Berenices', '42 Mly', 'Graceful razor-thin edge-on spiral with a bright golden bulge and dark dust band.'],
  ['NGC 4631', 'Whale Galaxy (C32)', 'Galaxy', 'Barred Spiral Galaxy', 12.702, 32.541, 9.2, 15.5, 2.7, 'Canes Venatici', '25 Mly', 'Distorted wedge-shaped edge-on spiral paired with companion dwarf NGC 4627.'],
  ['NGC 4656', 'Hockey Stick Galaxy', 'Galaxy', 'Interacting Spiral Galaxy', 12.733, 32.17, 10.5, 15, 3, 'Canes Venatici', '30 Mly', 'Tidally warped spiral galaxy sitting in the same wide field as the Whale Galaxy.'],
  ['NGC 4755', 'Jewel Box Cluster (C94)', 'Cluster', 'Open Cluster', 12.894, -60.367, 4.2, 10, 10, 'Crux', '6,440 ly', 'Compact sparkling cluster of blue-white supergiants anchored by a glowing orange star.'],
  ['NGC 5128', 'Centaurus A (C77)', 'Galaxy', 'Active Lenticular Galaxy', 13.424, -43.019, 6.8, 25.7, 20, 'Centaurus', '12 Mly', 'Dramatic nearby active galaxy sliced across its center by a massive dark dust lane.'],
  ['NGC 5139', 'Omega Centauri (C80)', 'Cluster', 'Globular Cluster', 13.447, -47.479, 3.7, 55, 55, 'Centaurus', '17,000 ly', 'Largest globular cluster in the Milky Way — roughly 10 million stars packed into one sphere.'],
  ['NGC 6543', 'Cat’s Eye Nebula (C6)', 'Nebula', 'Planetary Nebula', 17.976, 66.633, 8.1, 0.4, 0.4, 'Draco', '3,300 ly', 'Structurally intricate glowing emerald planetary nebula near the north ecliptic pole.'],
  ['NGC 6826', 'Blinking Planetary (C15)', 'Nebula', 'Planetary Nebula', 19.747, 50.525, 8.8, 0.4, 0.4, 'Cygnus', '2,000 ly', 'Famous visual illusion — appears to wink in and out as you shift between direct and averted vision.'],
  ['NGC 6888', 'Crescent Nebula (C27)', 'Nebula', 'Wolf-Rayet Emission Nebula', 20.201, 38.355, 7.4, 18, 12, 'Cygnus', '5,000 ly', 'Filamentary brain-like shell of ionized gas colliding with an earlier stellar wind.'],
  ['IC 1318', 'Sadr / Butterfly Nebula', 'Nebula', 'Diffuse Emission Nebula', 20.37, 40.25, 7.0, 180, 180, 'Cygnus', '4,900 ly', 'Immense glowing hydrogen clouds flanking Gamma Cygni (Sadr) in the Northern Cross.'],
  ['NGC 6946', 'Fireworks Galaxy (C12)', 'Galaxy', 'Intermediate Spiral Galaxy', 20.581, 60.154, 9.0, 11.5, 9.8, 'Cepheus', '25.2 Mly', 'Face-on spiral famous for ten observed supernovae, right next to open cluster NGC 6939.'],
  ['NGC 6960', 'Western Veil / Witch’s Broom (C34)', 'Nebula', 'Supernova Remnant', 20.761, 30.71, 7.0, 70, 6, 'Cygnus', '2,400 ly', 'Delicate glowing filaments passing directly behind bright foreground star 52 Cygni.'],
  ['NGC 6992', 'Eastern Veil Nebula (C33)', 'Nebula', 'Supernova Remnant', 20.94, 31.72, 7.0, 60, 8, 'Cygnus', '2,400 ly', 'Lacy crimson-and-teal arc forming the brightest edge of the Cygnus Loop remnant.'],
  ['NGC 7000', 'North America Nebula (C20)', 'Nebula', 'Emission Nebula', 20.988, 44.33, 4.0, 120, 100, 'Cygnus', '2,590 ly', 'Huge glowing emission nebula beside Deneb with the dramatic Cygnus Wall dust ridge.'],
  ['IC 5070', 'Pelican Nebula', 'Nebula', 'Emission Nebula', 20.847, 44.36, 8.0, 60, 50, 'Cygnus', '1,800 ly', 'Active star-forming nebula separated from the North America Nebula by dark dust.'],
  ['NGC 7009', 'Saturn Nebula (C55)', 'Nebula', 'Planetary Nebula', 21.07, -11.363, 8.0, 0.7, 0.4, 'Aquarius', '4,500 ly', 'Bright blue-green planetary nebula with delicate opposing ansae resembling Saturn’s rings.'],
  ['NGC 7023', 'Iris Nebula (C4)', 'Nebula', 'Reflection Nebula', 21.028, 68.163, 6.8, 18, 18, 'Cepheus', '1,300 ly', 'Sapphire-blue dusty reflection flower embedded inside dark Cepheus molecular clouds.'],
  ['IC 1396', 'Elephant’s Trunk Nebula', 'Nebula', 'Emission Nebula', 21.652, 57.5, 3.5, 170, 140, 'Cepheus', '2,400 ly', 'Expansive 3-degree H II basin containing the famous dark IC 1396A pillar.'],
  ['IC 5146', 'Cocoon Nebula (C19)', 'Nebula', 'Cluster & Emission Nebula', 21.891, 47.267, 7.2, 12, 12, 'Cygnus', '2,500 ly', 'Glowing magenta-and-blue star nursery capping the end of dark nebula Barnard 168.'],
  ['NGC 7293', 'Helix Nebula (C63)', 'Nebula', 'Planetary Nebula', 22.494, -20.837, 7.6, 25, 25, 'Aquarius', '655 ly', 'One of the closest and largest bright planetary nebulae — half the width of the full Moon.'],
  ['NGC 7331', 'Deer Lick Galaxy (C30)', 'Galaxy', 'Unbarred Spiral Galaxy', 22.618, 34.415, 9.5, 10.5, 3.7, 'Pegasus', '40 Mly', 'Often called the Milky Way’s twin, surrounded by tiny background galaxies and near Stephan’s Quintet.'],
  ['NGC 7380', 'Wizard Nebula (Sh2-142)', 'Nebula', 'Cluster & Emission Nebula', 22.785, 58.13, 7.2, 25, 20, 'Cepheus', '8,500 ly', 'Young open cluster wrapped in sculpted glowing hydrogen and oxygen gas pillars.'],
  ['NGC 7635', 'Bubble Nebula (C11)', 'Nebula', 'Emission Nebula', 23.346, 61.2, 10.0, 15, 8, 'Cassiopeia', '7,100 ly', 'Nearly spherical 7-light-year cavity inflated by a massive O-type star near M52.'],
  ['NGC 7662', 'Blue Snowball Nebula (C22)', 'Nebula', 'Planetary Nebula', 23.432, 42.535, 8.3, 0.6, 0.6, 'Andromeda', '5,600 ly', 'Compact, vivid cyan planetary nebula that responds well to high magnification.'],
];

export const EXTENDED_DEEP_SKY_CATALOG: ExtendedDsoEntry[] = RAW_EXTENDED.map((row, idx) => ({
  id: row[0].toLowerCase().replace(/\s+/g, ''),
  mNum: 200 + idx,
  ngc: row[0],
  name: `${row[1]} (${row[0]})`.replace(/\(C\d+\) \((NGC|IC)/, '($1').replace(/\)\)/, ')'),
  category: row[2],
  objectType: row[3],
  raHours: row[4],
  decDeg: row[5],
  magnitude: row[6],
  angularSize: `${row[7]}′×${row[8]}′`,
  majorArcmin: row[7],
  minorArcmin: row[8],
  constellation: row[9],
  distanceLabel: row[10],
  summary: row[11],
}));

export interface BrightStarRef {
  name: string;
  raHours: number;
  decDeg: number;
  mag: number;
}

/** 72 supplementary bright stars (mag ≤ 3.0) combined with BRIGHT_STARS for blind triangle plate solving. */
export const EXTRA_SOLVER_STARS: BrightStarRef[] = [
  { name: 'Achernar', raHours: 1.629, decDeg: -57.237, mag: 0.46 },
  { name: 'Hadar', raHours: 14.064, decDeg: -60.373, mag: 0.61 },
  { name: 'Acrux', raHours: 12.443, decDeg: -63.099, mag: 0.76 },
  { name: 'Mimosa', raHours: 12.795, decDeg: -59.689, mag: 1.25 },
  { name: 'Adhara', raHours: 6.977, decDeg: -28.972, mag: 1.50 },
  { name: 'Gacrux', raHours: 12.519, decDeg: -57.113, mag: 1.63 },
  { name: 'Shaula', raHours: 17.560, decDeg: -37.104, mag: 1.62 },
  { name: 'Elnath', raHours: 5.438, decDeg: 28.607, mag: 1.65 },
  { name: 'Miaplacidus', raHours: 9.220, decDeg: -69.717, mag: 1.67 },
  { name: 'Alnair', raHours: 22.137, decDeg: -46.961, mag: 1.74 },
  { name: 'Mirfak', raHours: 3.405, decDeg: 49.861, mag: 1.79 },
  { name: 'Wezen', raHours: 7.140, decDeg: -26.393, mag: 1.83 },
  { name: 'Kaus Australis', raHours: 18.403, decDeg: -34.385, mag: 1.85 },
  { name: 'Avior', raHours: 8.375, decDeg: -59.509, mag: 1.86 },
  { name: 'Sargas', raHours: 17.622, decDeg: -42.998, mag: 1.86 },
  { name: 'Menkalinan', raHours: 5.992, decDeg: 44.947, mag: 1.90 },
  { name: 'Atria', raHours: 16.811, decDeg: -69.028, mag: 1.91 },
  { name: 'Alhena', raHours: 6.629, decDeg: 16.399, mag: 1.93 },
  { name: 'Peacock', raHours: 20.427, decDeg: -56.735, mag: 1.94 },
  { name: 'Mirzam', raHours: 6.378, decDeg: -17.956, mag: 1.98 },
  { name: 'Alphard', raHours: 9.460, decDeg: -8.659, mag: 1.99 },
  { name: 'Hamal', raHours: 2.120, decDeg: 23.462, mag: 2.01 },
  { name: 'Diphda', raHours: 0.726, decDeg: -17.987, mag: 2.04 },
  { name: 'Nunki', raHours: 18.921, decDeg: -26.297, mag: 2.05 },
  { name: 'Menkent', raHours: 14.111, decDeg: -36.370, mag: 2.06 },
  { name: 'Rasalhague', raHours: 17.582, decDeg: 12.560, mag: 2.08 },
  { name: 'Kochab', raHours: 14.845, decDeg: 74.156, mag: 2.07 },
  { name: 'Algol', raHours: 3.136, decDeg: 40.956, mag: 2.12 },
  { name: 'Denebola', raHours: 11.818, decDeg: 14.572, mag: 2.14 },
  { name: 'Sadr', raHours: 20.370, decDeg: 40.257, mag: 2.23 },
  { name: 'Alphecca', raHours: 15.578, decDeg: 26.715, mag: 2.22 },
  { name: 'Eltanin', raHours: 17.943, decDeg: 51.489, mag: 2.24 },
  { name: 'Algieba', raHours: 10.333, decDeg: 19.841, mag: 2.01 },
  { name: 'Scheat', raHours: 23.063, decDeg: 28.083, mag: 2.44 },
  { name: 'Markab', raHours: 23.079, decDeg: 15.205, mag: 2.49 },
  { name: 'Algenib', raHours: 0.220, decDeg: 15.184, mag: 2.83 },
  { name: 'Enif', raHours: 21.736, decDeg: 9.875, mag: 2.38 },
  { name: 'Gienah Cyg', raHours: 20.770, decDeg: 33.970, mag: 2.48 },
  { name: 'Fawaris', raHours: 19.750, decDeg: 45.131, mag: 2.87 },
  { name: 'Alderamin', raHours: 21.310, decDeg: 62.586, mag: 2.45 },
  { name: 'Aludra', raHours: 7.402, decDeg: -29.303, mag: 2.45 },
  { name: 'Zosma', raHours: 11.235, decDeg: 20.524, mag: 2.56 },
  { name: 'Izar', raHours: 14.750, decDeg: 27.074, mag: 2.35 },
  { name: 'Muphrid', raHours: 13.911, decDeg: 18.398, mag: 2.68 },
  { name: 'Sabik', raHours: 17.173, decDeg: -15.725, mag: 2.43 },
  { name: 'Dschubba', raHours: 16.006, decDeg: -22.622, mag: 2.29 },
  { name: 'Acrab', raHours: 16.091, decDeg: -19.805, mag: 2.62 },
  { name: 'Larawag', raHours: 16.836, decDeg: -34.293, mag: 2.29 },
  { name: 'Girtab', raHours: 17.708, decDeg: -39.030, mag: 2.39 },
  { name: 'Kaus Media', raHours: 18.350, decDeg: -29.828, mag: 2.72 },
  { name: 'Kaus Borealis', raHours: 18.466, decDeg: -25.422, mag: 2.82 },
  { name: 'Ascella', raHours: 19.043, decDeg: -29.880, mag: 2.60 },
  { name: 'Tarazed', raHours: 19.771, decDeg: 10.613, mag: 2.72 },
  { name: 'Menkar', raHours: 3.038, decDeg: 4.090, mag: 2.54 },
  { name: 'Sheratan', raHours: 1.911, decDeg: 20.808, mag: 2.64 },
  { name: 'Arneb', raHours: 5.546, decDeg: -17.822, mag: 2.58 },
  { name: 'Nihal', raHours: 5.471, decDeg: -20.759, mag: 2.81 },
  { name: 'Phact', raHours: 5.661, decDeg: -34.074, mag: 2.65 },
  { name: 'Mahasim', raHours: 5.995, decDeg: 37.213, mag: 2.65 },
  { name: 'Hassaleh', raHours: 4.950, decDeg: 33.166, mag: 2.69 },
  { name: 'Alcyone', raHours: 3.791, decDeg: 24.105, mag: 2.87 },
  { name: 'Zeta Tau', raHours: 5.627, decDeg: 21.143, mag: 2.97 },
  { name: 'Zubeneschamali', raHours: 15.283, decDeg: -9.383, mag: 2.61 },
  { name: 'Zubenelgenubi', raHours: 14.848, decDeg: -16.042, mag: 2.75 },
  { name: 'Unukalhai', raHours: 15.738, decDeg: 6.426, mag: 2.63 },
  { name: 'Porrima', raHours: 12.694, decDeg: -1.449, mag: 2.74 },
  { name: 'Vindemiatrix', raHours: 13.036, decDeg: 10.959, mag: 2.85 },
  { name: 'Gienah Crv', raHours: 12.263, decDeg: -17.542, mag: 2.58 },
  { name: 'Kraz', raHours: 12.573, decDeg: -23.397, mag: 2.65 },
  { name: 'Cor Caroli', raHours: 12.934, decDeg: 38.318, mag: 2.89 },
  { name: 'Rastaban', raHours: 17.507, decDeg: 52.301, mag: 2.79 },
  { name: 'Cebalrai', raHours: 17.725, decDeg: 4.567, mag: 2.76 },
  { name: 'Ankaa', raHours: 0.438, decDeg: -42.306, mag: 2.40 },
  { name: 'Beta Gruis', raHours: 22.711, decDeg: -46.885, mag: 2.13 },
  { name: 'Suhail', raHours: 9.133, decDeg: -43.433, mag: 2.23 },
  { name: 'Naos', raHours: 8.060, decDeg: -40.003, mag: 2.21 },
  { name: 'Aspidiske', raHours: 9.285, decDeg: -59.275, mag: 2.21 },
  { name: 'Regor', raHours: 8.159, decDeg: -47.337, mag: 1.75 },
  { name: 'Deneb Algedi', raHours: 21.784, decDeg: -16.127, mag: 2.85 },
  { name: 'Sadalmelik', raHours: 22.096, decDeg: -0.320, mag: 2.95 },
  { name: 'Sadalsuud', raHours: 21.526, decDeg: -5.571, mag: 2.90 },
  { name: 'Alpha Centauri', raHours: 14.660, decDeg: -60.834, mag: -0.01 },
];
