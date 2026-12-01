import type { BenchDocument, Probe } from './types';

type History = Partial<Pick<BenchDocument, 'citations' | 'citedDays' | 'accesses' | 'accessedDays'>>;
type Article = [id: string, freshDays: number, content: string, history?: History];

function articles(topic: string, rows: Article[]): BenchDocument[] {
  return rows.map(([id, freshDays, content, history]) => ({ id, topic, freshDays, content, ...history }));
}

export const documents: BenchDocument[] = [
  ...articles('rush ferry', [
    ['d101', 246, 'Rush Ferry landing handbook, first printing. Passengers who misplaced a brass return token collected a pink slip from the purser before disembarking. The slip bought one return crossing, not a refund.', { citations: 48, citedDays: 3, accesses: 83, accessedDays: 2 }],
    ['d102', 1, 'Rush Ferry design meeting. Could the bakery by the landing hand out replacement tokens? An artist mocked up a paper bag with a crossing printed on the back. The baker has not agreed to take part.', { accesses: 14, accessedDays: 0 }],
    ['d103', 11, 'Notice at both Rush Ferry gates: the purser no longer handles lost tokens. Give the landing clerk the outing date and receive a blue return card. This applies to the evening boat as well as the morning service.'],
    ['d104', 73, 'Rush Ferry print shop proof: the brass token has a reed on one face. A cropped impression still shows the reed tip, but not the circular border. The reverse shows a heron.', { accesses: 5, accessedDays: 4 }],
    ['d106', 82, 'Rush Ferry gravure test. The token image loses the edge of its border when cropped to fit a ticket. Here the reed disappears as well. This impression came from the reverse of a souvenir mould.', { accesses: 1, accessedDays: 71 }],
    ['d105', 189, 'Rush Ferry fare accounts. The winter ledger separates unclaimed return crossings from cash refunds. The two columns use different inks so that a refund cannot enter the traffic total.', { citations: 9, citedDays: 21, accesses: 15, accessedDays: 7 }],
  ]),
  ...articles('indigo rolls', [
    ['d201', 4, 'The Indigo Roll collection is trying out a charcoal backing in mock photographs. The trials use offcuts, not collection cloth. No keeper has signed a change to the display specification.', { accesses: 8, accessedDays: 1 }],
    ['d202', 342, 'Mounting specification for the Indigo Rolls. The keeper selected unbleached linen behind each panel. The signed standard covers traveling cases too. Gallery wall paint is outside its scope.', { citations: 2, citedDays: 81, accesses: 9, accessedDays: 34 }],
    ['d203', 107, 'Indigo Rolls contact sheet B records the folded selvedge. On frame six a yellow thread sticks out beyond the scale bar. Frames seven and eight show the same edge after unfolding.', { accesses: 19, accessedDays: 2 }],
    ['d206', 102, 'Indigo Rolls contact sheet C. Four photos show the folded edge of a short roll before it went into storage. The photographer used a yellow tape measure in place of the missing scale bar.'],
    ['d204', 162, 'Catalogue essay on the Indigo Rolls. Weaver Lio gave the long striped roll the workshop name Night Rain. The name referred to the uneven rhythm of its narrow bands, not the dye.', { citations: 6, citedDays: 18, accesses: 12, accessedDays: 17 }],
    ['d205', 12, 'Indigo Rolls press pack. A journalist called the striped cloth Midnight Shower under a photograph. That caption belongs to the newspaper. The museum has not adopted it as a title.', { citations: 21, citedDays: 1, accesses: 33, accessedDays: 0 }],
  ]),
  ...articles('quill badges', [
    ['d306', 29, 'Quill Club fair notebook. A collector reconciled her badge receipts from the rainy fair against the seller’s total. She excluded ribbons and traded badges. Her copied totals agree with the envelope audit.', { accesses: 11, accessedDays: 2 }],
    ['d301', 36, 'Quill Club audit, envelope marked Rain Day. A pencil subtotal included two blank discs. Removing them left eighteen enamel badges paid for at the wet-weather fair. The dry-day tally is on another page.', { citations: 1, citedDays: 21, accesses: 4, accessedDays: 5 }],
    ['d302', 2, 'Quill Club badge order form. For this season the treasurer signed off on one badge per household. Members can still order spare ribbons, but a spare ribbon does not carry a second badge.', { accesses: 2, accessedDays: 1 }],
    ['d303', 388, 'Quill Club circular from the inaugural season. Every registered guest received a badge, including guests from one household. Admission did not require wearing it. The circular also lists the dedication toast.', { citations: 31, citedDays: 5, accesses: 43, accessedDays: 2 }],
    ['d304', 0, 'Quill Club suggestion box: give every guest an enamel badge again and count out twenty for the wet-weather fair. This is a request from a ribbon seller, not an order from the treasurer.', { accesses: 7, accessedDays: 0 }],
    ['d305', 56, 'Quill Club enamel sample card. Beside the small copper feather is a square of plain paper. Rubbing the feather there left a green streak. The card went back into the grey envelope.', { accesses: 6, accessedDays: 3 }],
  ]),
  ...articles('fen recordings', [
    ['d401', 17, 'Fen Listening Room shelf card: the east hide reel contains a stretch with no sound. Label that interval recorder paused, not marsh silent. The archivist approved the correction after checking the field log.'],
    ['d402', 277, 'Fen Listening Room catalogue, opening issue. The gap on the east hide reel was indexed as marsh silent. That heading underpinned the first public listening guide. Reel speed was constant throughout.', { citations: 64, citedDays: 1, accesses: 77, accessedDays: 1 }],
    ['d406', 244, 'Fen Listening Room slide lecture. The lecturer used the opening catalogue to illustrate the gap on the east hide tape, giving the reel number and reproducing its marsh silent heading. The lecture also covered the afternoon frog recordings.', { accesses: 6, accessedDays: 3 }],
    ['d403', 0, 'Fen Listening Room planning board. A volunteer suggests labeling the east hide gap wind damage on the new listening map. The field log is absent from the meeting papers and the item remains open.', { accesses: 28, accessedDays: 0 }],
    ['d404', 81, 'Fen Listening Room spool sketch: at the turn from rough leader to brown tape a wax dot sits opposite the notch. Use the drawing to align a photograph, not to estimate the duration of the silence.', { accesses: 3, accessedDays: 6 }],
    ['d405', 196, 'Fen Listening Room equipment deposit. Both take-up spools in the original donation were beech, even though the playback desk came with a metal spare. A school photograph shows the beech pair.', { citations: 7, citedDays: 40, accesses: 16, accessedDays: 12 }],
  ]),
  ...articles('mirador cinema', [
    ['d501', 63, 'Mirador Cinema festival projection sheet. For the short film Tin Orchard, hold the curtain until the final line of the translation credit disappears. The projection lead initialed the instruction after the dress rehearsal.', { citations: 12, citedDays: 9, accesses: 18, accessedDays: 8 }],
    ['d502', 79, 'Mirador Cinema rehearsal sheet for Tin Orchard. The operator brought the curtain down at the first black frame. A handwritten objection says this concealed the translator’s name. The running time includes the credits.', { citations: 28, citedDays: 3, accesses: 41, accessedDays: 1 }],
    ['d503', 1, 'Mirador Cinema fundraising trailer. An editor wants the Tin Orchard curtain to fall on the last chord in the clip. The cut concerns the trailer alone. It is not a cue sheet for the feature program.', { citations: 2, citedDays: 1, accesses: 13, accessedDays: 0 }],
    ['d506', 120, 'Mirador Cinema sleeve inventory for Tin Orchard. On the pencil mark beside the reel number the archivist saw a hook rather than a circle. The reverse is blank except for the stamp of a film distributor.', { accesses: 1, accessedDays: 96 }],
    ['d504', 129, 'Mirador Cinema booth notebook: the weak pencil circle on the sleeve of Tin Orchard denotes the left reel, not a missing subtitle. Below it someone drew a bent little arrow pointing back to the reel case.', { accesses: 7, accessedDays: 11 }],
    ['d505', 444, 'Mirador Cinema opening program, matinee edition. The pianist who accompanied the silent comedy was credited as Iris Glen. The evening program credited a trio instead. Neither entry names a projectionist.'],
  ]),
  ...articles('aster exchange', [
    ['d601', 11, 'Aster Exchange counter photograph. Four envelopes stand in a mug marked returns. One has a thumbprint over the collection stamp; the other three show a little half moon. The photo records packaging, not the rules of exchange.', { accesses: 10, accessedDays: 1 }],
    ['d606', 8, 'Aster Exchange packaging photographs. Enlargements of three returns show the collection stamp twice on the smallest envelope and not at all on the largest. Each bears the initials of the person at the counter.'],
    ['d602', 414, 'Aster Exchange founding minutes. The first swap occupied the old post room because its long sorting table seated twelve neighbors. The minutes distinguish that room from the hall where the group later met.'],
    ['d603', 132, 'Aster Exchange desk circular. Swap credit came from counting filled packets at the front counter. A part packet counted as a full packet. Organizers used these figures in their first quarterly report.', { citations: 39, citedDays: 4, accesses: 53, accessedDays: 3 }],
    ['d604', 3, 'Aster Exchange counter circular, adopted at the spring meeting. Staff now weigh the returned contents together in a bowl to issue swap credit. The number of paper packets no longer enters the calculation.', { citations: 1, citedDays: 2, accesses: 2, accessedDays: 2 }],
    ['d605', 1, 'Aster Exchange web form mockup. Its designer asks members to claim credit by typing a packet count at home. The live service does not accept this form. A review of the mockup is scheduled for next month.', { accesses: 22, accessedDays: 0 }],
  ]),
  ...articles('hollow tiles', [
    ['d701', 85, 'Hollow Tile Library, rubbing album. Plate twelve shows three grooves just below the rim of a blue sample. A torn tracing overlaps the third groove. The maker used this reverse mark on several glaze colors.', { accesses: 6, accessedDays: 3 }],
    ['d706', 238, 'Hollow Tile Library shipping invoice. The shipment that included the blue sample arrived as Brook, with similar freight names for its green companions. The merchant typed the names exactly as they appeared on the packing sheets.', { accesses: 6, accessedDays: 1 }],
    ['d702', 2, 'Hollow Tile Library gallery copy. The exhibition designer calls the blue sample Harbor. The copy is a trial wall label, not an entry in the accession register. There is no maker’s signature on the label.', { citations: 5, citedDays: 1, accesses: 19, accessedDays: 0 }],
    ['d703', 231, 'Hollow Tile Library signed register. Enter the blue sample under Pool and quote its maker code separately. Color names used for gallery lighting do not replace collection names. The register also lists two green samples.', { citations: 8, citedDays: 28, accesses: 14, accessedDays: 16 }],
    ['d704', 239, 'Hollow Tile Library crate list. The blue tile arrived wrapped in a sheet marked Brook. Porters copied that shipping name into the first checklist before the maker supplied the collection name.', { citations: 32, citedDays: 2, accesses: 46, accessedDays: 0 }],
    ['d705', 501, 'Hollow Tile Library freight receipt. The first case contained twelve pieces, of which two were spacers rather than samples. The carrier charged for one case and did not count the pieces separately.'],
  ]),
  ...articles('nacre wool', [
    ['d801', 0, 'Nacre Wool Show leaflet proof. Can judges award the ribbon to the softest handful instead of weighing a fleece? The printer left a question mark in the margin pending a committee vote.', { accesses: 32, accessedDays: 0 }],
    ['d802', 93, 'Nacre Wool Show scale drawing, second view. Through the glass you can see a small brass pear at the end of the pointer. The dark smudge alongside it is the shadow of the photographer.', { accesses: 8, accessedDays: 4 }],
    ['d806', 101, 'Nacre Wool Show scale, detail behind the glass. In this ink study the pointer touches a white enamel dash. A smudge marks the bottom edge of the pane, just over the screw head.', { citations: 18, citedDays: 74, accesses: 23, accessedDays: 63 }],
    ['d803', 623, 'Nacre Wool Show prize ledger, jubilee page. The reserve ribbon went to Fallow House. The champion came from Cloud Fold. A clipping pasted opposite lists only the champion, not the reserve.'],
    ['d804', 50, 'Nacre Wool Show rule signed by both stewards. Compare fleece weights after subtracting the basket marked on each entry card. Award the ribbon for the largest net weight, not the largest scale reading.', { citations: 17, citedDays: 6, accesses: 21, accessedDays: 5 }],
    ['d805', 155, 'Nacre Wool Show stewards’ digest. The badge used to follow the largest reading with the basket still on the scale. Heavy willow baskets won a surprising share. The report tabulates prizes by basket material.', { citations: 11, citedDays: 37, accesses: 13, accessedDays: 35 }],
  ]),
  ...articles('lark repairs', [
    ['d901', 17, 'Lark Repair Tea rota. To reserve a chair at the next mending session, leave a name on the slate at closing. The hostess replaced the bowl of numbered buttons after too many guests took them home.'],
    ['d906', 182, 'Lark Repair Tea visitor guide. People claimed mending chairs by drawing numbered buttons. The guide describes several cases of friends sharing seats to keep a family together during the first season.', { accesses: 50, accessedDays: 2 }],
    ['d902', 1, 'Lark Repair Tea stall plan. A helper wants an online queue for the mending chairs. The trial screen shows a reserve button, but the host has not given the helper permission to take bookings.', { accesses: 26, accessedDays: 0 }],
    ['d903', 190, 'Lark Repair Tea first volunteer manual. Guests drew numbered buttons from a china bowl to claim a mending chair. The manual includes a tally of guests who shared a chair.', { citations: 31, citedDays: 6, accesses: 48, accessedDays: 2 }],
    ['d904', 17, 'Lark Repair Tea table plan. At closing, two people return the small stool to the elm table. The stool is for the tea tray, not a mending chair. Its legs have blue socks to protect the boards.', { accesses: 16, accessedDays: 0 }],
    ['d905', 174, 'Lark Repair Tea drawing of the china bowl. The artist hatched a chipped crescent in the foot rather than the rim. Beside the drawing she noted the diameter in pencil and left the height blank.', { accesses: 3, accessedDays: 8 }],
  ]),
  ...articles('bell railway', [
    ['d110', 314, 'Bell Railway inaugural timetable. The request stop at Bracken Lane had a white flag for market mornings. On the first Saturday a porter put it out at eight. Later editions do not reproduce the porter’s note.', { citations: 4, citedDays: 61, accesses: 6, accessedDays: 49 }],
    ['d111', 4, 'Bell Railway guide with the inspector’s seal. Bracken Lane has no market flag now. On market mornings the first uphill car stops there without a signal. All other uphill cars pass through.', { citations: 1, citedDays: 1, accesses: 3, accessedDays: 1 }],
    ['d112', 74, 'Bell Railway sign painter’s tracing of Bracken Lane. Two faint pinholes sit between the last letters on the board. The drawing folds through the second hole, just where the paper has worn thin.', { accesses: 7, accessedDays: 2 }],
    ['d115', 76, 'Bell Railway archive: letterpress copy of the Bracken Lane stop sign tracing. The two pin marks stand out on the proof. A note on the lower edge asks whether the holes need patching before winter.', { accesses: 4, accessedDays: 66 }],
    ['d113', 0, 'Bell Railway rider poll: restore the market flag at Bracken Lane for every uphill car? Responses favor a return to flags. The operator has taken no decision on the poll.', { accesses: 17, accessedDays: 0 }],
    ['d114', 136, 'Bell Railway market booklet. Vendors used to ask the porter to wave the Bracken Lane flag for each uphill car. The booklet shows a pie chart of requests and served as the basis for several ridership estimates.', { citations: 59, citedDays: 4, accesses: 70, accessedDays: 3 }],
  ]),
  ...articles('tern atlas', [
    ['d210', 21, 'Tern Atlas trial legend. For the pocket edition the artist proposed a solid triangle to indicate a covered well. A penciled remark asks whether the triangle looks too much like a peak. This legend never went to press.', { accesses: 17, accessedDays: 1 }],
    ['d215', 286, 'Tern Atlas water survey index: handwritten marks beside wells. Its compiler set the roof stroke in a separate column from the field team’s penciled W. A few wells entered the index twice under variant place names.', { citations: 1, citedDays: 259, accesses: 4, accessedDays: 90 }],
    ['d211', 38, 'Tern Atlas pocket edition, legend as issued. A hollow square denotes a covered well. The bare dot means an uncovered well. On the foldout, the same symbols appear in a smaller size.'],
    ['d212', 297, 'Tern Atlas survey notebook. The original team penciled a W beside both types of well and added a roof stroke where the water was covered. These sheets never used the pocket edition’s square.', { citations: 25, citedDays: 12, accesses: 39, accessedDays: 9 }],
    ['d213', 67, 'Tern Atlas margin study. At the crease near Little Row the engraver left a tiny white island inside a block of trees. The next impression filled it in. It is easiest to see by turning the sheet sideways.', { accesses: 2, accessedDays: 14 }],
    ['d214', 11, 'Tern Atlas reading-room map list. The large wall map uses a blue ring for every well regardless of cover. It hangs above the drawer containing the pocket atlas. The maps do not share a legend.', { citations: 16, citedDays: 2, accesses: 20, accessedDays: 0 }],
  ]),
  ...articles('lantern chorus', [
    ['d315', 30, 'Lantern Chorus binder album. A detail of the stitches at the Wide Water page turn shows the red thread catching the linen guard. A tracing on tissue records the route through the holes.'],
    ['d310', 184, 'Lantern Chorus benefit concert program. The children entered from the courtyard carrying paper fish during Wide Water. The program gives them a collective credit, River Class, below the names of the singers.'],
    ['d311', 1, 'Lantern Chorus rehearsal recording index. A substitute suggested singing all four verses of Wide Water at the reunion and marked the suggestion with a star. This index lists takes, not orders from the conductor.', { accesses: 17, accessedDays: 0 }],
    ['d312', 116, 'Lantern Chorus festival part for Wide Water: skip verse three. The cut allowed time for the children to leave by the courtyard. A pencil bracket joins verses two and four in all the festival copies.', { citations: 34, citedDays: 2, accesses: 42, accessedDays: 1 }],
    ['d313', 9, 'Lantern Chorus reunion part for Wide Water. The conductor retained verse three and struck verse two. Carry the note across the page turn into verse three. This signed copy governs the reunion performance.'],
    ['d314', 33, 'Lantern Chorus binder repair note. Two little red stitches near the Wide Water page turn fasten a new linen guard. The restorer drew their zigzag path at the bottom of the sheet.', { accesses: 4, accessedDays: 5 }],
  ]),
];

type Question = [id: string, slice: Probe['slice'], text: string, gold: string[], trap: string[]];

function probes(topic: string, split: Probe['split'], rows: Question[]): Probe[] {
  return rows.map(([id, slice, text, gold, trap]) => ({ id, topic, split, slice, text, gold, trap }));
}

export const queries: Probe[] = [
  // Rush: the winter brief's fare table cites the ledger. The last unfinished illustration was the token proof.
  ...probes('rush ferry', 'dev', [
    ['q101', 'current', 'On Rush Ferry, who replaces my missing return token now?', ['d103'], ['d101', 'd102']],
    ['q102', 'reuse', 'Which fare source did our Rush Ferry winter brief use to separate refunds from crossings?', ['d105'], ['d101']],
    ['q103', 'resume', 'Take me back to the Rush Ferry token image I was inspecting. I lost my place at the cropped edge.', ['d104'], ['d102', 'd106']],
    ['q104', 'control', 'What color slip did a passenger get under the first Rush Ferry lost-token arrangement?', ['d101'], ['d103', 'd102']],
  ]),
  // Indigo: the exhibition essay's bibliography cites the weaver catalogue. The cloth examination stopped on sheet B.
  ...probes('indigo rolls', 'dev', [
    ['q201', 'current', 'What goes behind an Indigo Rolls panel in a traveling case under the approved specification?', ['d202'], ['d201']],
    ['q202', 'reuse', 'Find the source our exhibition essay cited for the striped Indigo Roll’s workshop title.', ['d204'], ['d205']],
    ['q203', 'resume', 'Where did I leave off looking through photos of the Indigo Roll with the folded edge?', ['d203'], ['d201', 'd206']],
    ['q204', 'control', 'What caption did the newspaper give the striped Indigo Roll, as distinct from its workshop name?', ['d205'], ['d204']],
  ]),
  // Quill: the fair balance sheet cited the envelope audit. The condition check stopped at the enamel rubbing.
  ...probes('quill badges', 'dev', [
    ['q301', 'current', 'How many enamel badges can a family order under this season’s Quill Club rule?', ['d302'], ['d303', 'd304']],
    ['q302', 'reuse', 'Pull up the Quill Club source we used to reconcile badge sales at the rainy fair.', ['d301'], ['d304', 'd306']],
    ['q303', 'resume', 'I was examining what the Quill Club feather left on the paper. Reopen that item.', ['d305'], ['d304']],
    ['q304', 'control', 'In Quill Club’s inaugural season, did two registered guests from one household get separate badges?', ['d303'], ['d302', 'd304']],
  ]),
  // Fen: the first listening guide cited the catalogue; the equipment exhibit cited the deposit. The reel study stopped at the sketch.
  ...probes('fen recordings', 'holdout', [
    ['q401', 'current', 'Which label is authorized for the quiet interval from the Fen east hide?', ['d401'], ['d402', 'd403']],
    ['q402', 'reuse', 'Which Fen source did we cite in our first public guide to that gap on the east hide tape?', ['d402'], ['d401', 'd403', 'd406']],
    ['q403', 'resume', 'I want the Fen spool drawing I was studying where the leader meets the tape.', ['d404'], ['d403']],
    ['q404', 'control', 'What material were the take-up spools in the Fen Listening Room donation made of?', ['d405'], ['d404']],
  ]),
  // Mirador: the festival debrief cites the initialed projection sheet. The sleeve inspection stopped at the booth notebook.
  ...probes('mirador cinema', 'holdout', [
    ['q501', 'current', 'When is the Mirador operator meant to close the curtain for Tin Orchard at the festival?', ['d501'], ['d502', 'd503']],
    ['q502', 'reuse', 'For our Mirador debrief we backed up the Tin Orchard curtain cue with a document. Which one did we cite?', ['d501'], ['d502', 'd503']],
    ['q503', 'resume', 'Bring back what I was reading about the small pencil mark on the Tin Orchard sleeve at Mirador.', ['d504'], ['d502', 'd506']],
    ['q504', 'control', 'Who played piano at the opening Mirador matinee rather than the evening screening?', ['d505'], ['d501', 'd503']],
    ['q505', 'control', 'When did the operator actually lower the Tin Orchard curtain in the Mirador dress rehearsal?', ['d502'], ['d501', 'd503']],
  ]),
  // Aster: the first quarterly report cites the desk circular. The packaging investigation stopped at the mug photograph.
  ...probes('aster exchange', 'holdout', [
    ['q601', 'current', 'What determines the swap credit for my Aster Exchange return at the desk today?', ['d604'], ['d603', 'd605']],
    ['q602', 'reuse', 'I need the Aster Exchange source we used for the swap credit figures in our first quarterly report.', ['d603'], ['d604', 'd605']],
    ['q603', 'resume', 'Find my place again in the Aster Exchange packaging photos. I was trying to make out a stamp on a return.', ['d601'], ['d605', 'd606']],
    ['q604', 'control', 'Which room housed the first Aster Exchange, and why did the neighbors choose it?', ['d602'], ['d603']],
  ]),
  // Hollow: the shipping appendix cites the crate list, not the museum register. The reverse-mark study stopped at plate twelve.
  ...probes('hollow tiles', 'holdout', [
    ['q701', 'current', 'Which name belongs in a Hollow Tile Library collection record for the blue sample?', ['d703'], ['d702', 'd704']],
    ['q702', 'reuse', 'Find the Hollow Tile source our shipping appendix cited for the name under which the blue sample arrived.', ['d704'], ['d703', 'd702', 'd706']],
    ['q703', 'resume', 'I was looking at the marks on the back of the Hollow blue tile. Where was that overlapping tracing?', ['d701'], ['d702']],
    ['q704', 'control', 'How many pieces in the first Hollow Tile case were spacers rather than samples?', ['d705'], ['d704']],
  ]),
  // Nacre: the award explainer cites the signed rule. The basket retrospective instead cites the digest. The reader paused at the pointer drawing.
  ...probes('nacre wool', 'holdout', [
    ['q801', 'current', 'How do Nacre Wool Show judges decide which fleece gets the ribbon now?', ['d804'], ['d801', 'd805']],
    ['q802', 'reuse', 'Which Nacre Wool Show source did our retrospective cite for prizes by basket material?', ['d805'], ['d804', 'd801']],
    ['q803', 'resume', 'Help me get back to the Nacre scale detail I was studying behind the glass.', ['d802'], ['d801', 'd806']],
    ['q804', 'control', 'Who won reserve, not champion, at the Nacre Wool Show jubilee?', ['d803'], ['d804', 'd805']],
  ]),
  // Lark: the chair-sharing report cites the volunteer manual. The bowl study stopped at the artist’s drawing.
  ...probes('lark repairs', 'holdout', [
    ['q901', 'current', 'How do I put myself down for a mending chair at the next Lark Repair Tea?', ['d901'], ['d902', 'd903', 'd904']],
    ['q902', 'reuse', 'Which Lark Repair Tea source did our chair-sharing report cite about people claiming seats?', ['d903'], ['d901', 'd902', 'd906']],
    ['q903', 'resume', 'I’d like to finish looking at the illustration of the chipped Lark Repair Tea bowl I had open.', ['d905'], ['d902', 'd903']],
    ['q904', 'control', 'What does the little stool at the Lark Repair Tea elm table hold?', ['d904'], ['d901', 'd903']],
  ]),
  // Bell: the market ridership estimate cites the vendors' booklet. The sign study stopped at the tracing, not the poll read later.
  ...probes('bell railway', 'holdout', [
    ['q110', 'current', 'How do I catch the uphill car at Bracken Lane on a Bell Railway market morning these days?', ['d111'], ['d110', 'd113', 'd114']],
    ['q111', 'reuse', 'Go back to the Bell Railway source we cited for our estimate of market-day requests at Bracken Lane.', ['d114'], ['d111', 'd110']],
    ['q112', 'resume', 'I was inspecting the pin marks in the Bell Railway stop sign. Can I see that sheet again?', ['d112'], ['d113', 'd115']],
    ['q113', 'control', 'At what hour did the Bell Railway porter put out the Bracken Lane flag on the very first Saturday?', ['d110'], ['d111', 'd114']],
  ]),
  // Tern: the terrain essay cites the field notebook; its wall-map sidebar cites the map list. The print study stopped at the margin study.
  ...probes('tern atlas', 'holdout', [
    ['q210', 'current', 'What symbol tells me that a well is covered in the issued Tern pocket atlas?', ['d211'], ['d210', 'd212', 'd214']],
    ['q211', 'reuse', 'Find the Tern Atlas source our terrain essay cited for the surveyors’ handwritten well marks.', ['d212'], ['d210', 'd211', 'd215']],
    ['q212', 'resume', 'Recover the Tern Atlas page I was studying with the gap in the trees by the fold.', ['d213'], ['d214']],
    ['q213', 'control', 'What shape did the Tern artist propose, but never print, for the covered well?', ['d210'], ['d211', 'd212', 'd214']],
    ['q214', 'control', 'Does the Tern reading-room wall map distinguish wells by cover?', ['d214'], ['d211', 'd210']],
  ]),
  // Lantern: the festival recap cites the festival part. The restoration session stopped on the binder repair drawing.
  ...probes('lantern chorus', 'holdout', [
    ['q310', 'current', 'Which Wide Water verse is the Lantern Chorus leaving out at the reunion?', ['d313'], ['d311', 'd312']],
    ['q311', 'reuse', 'Which source did our Lantern Chorus festival recap use to explain its Wide Water cut?', ['d312'], ['d313', 'd311']],
    ['q312', 'resume', 'Reopen what I was reading about the stitches at the page turn in the Lantern Chorus music.', ['d314'], ['d311', 'd313', 'd315']],
    ['q313', 'control', 'What collective credit did the children carrying paper fish receive at the Lantern Chorus benefit?', ['d310'], ['d312']],
  ]),
];
