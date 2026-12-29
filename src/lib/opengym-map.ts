// Nomes do Carga → código do exercício na biblioteca que o openGym usa.
// Só entram equivalências diretas; o resto vai como exercício próprio, com o nome do Carga.
const MAP: Record<string, string> = {
  // Peito
  "Supino reto barra": "0025", "Supino reto": "0025", "Supino reto com barra": "0025",
  "Supino reto com halteres": "0289", "Supino inclinado": "0314", "Supino inclinado com halteres": "0314",
  "Supino inclinado com barra": "0047", "Supino inclinado na máquina": "1299",
  "Supino declinado com barra": "0033", "Supino declinado com halteres": "0301",
  "Supino declinado na máquina": "1300", "Supino guilhotina": "0045",
  "Supino máquina": "0577", "Chest Press": "0577",
  "Peck deck (voador)": "0596", "Crucifixo máquina": "0596", "Crucifixo com halteres": "0308",
  "Crucifixo inclinado com halteres": "0319", "Crucifixo declinado com halteres": "0302",
  "Cross over polia alta": "1269", "Crossover": "0188", "Crossover na polia": "0188", "Cross over polia baixa": "0179",
  "Flexão de braço": "0662", "Flexão diamante": "0283", "Flexão inclinada": "0493", "Flexão com pés elevados": "0279",
  "Pullover": "0375", "Pullover com halter": "0375", "Pullover na polia": "0238",
  // Costas
  "Puxada aberta": "0150", "Puxada frontal na polia": "0150", "Pulldown": "0198",
  "Puxada fechada": "2616", "Puxada triângulo": "2616", "Puxada neutra": "0818", "Puxada supinada": "0245",
  "Puxada na máquina": "0579", "Pulldown com corda": "0237",
  "Remada baixa": "0861", "Remada baixa na polia": "0861", "Remada aberta": "0218",
  "Remada fechada máquina": "0588", "Remada máquina (peito apoiado)": "1350", "Remada unilateral na máquina": "1313",
  "Remada curvada": "0027", "Remada curvada com barra": "0027", "Remada cavalinho": "0606",
  "Remada unilateral": "0292", "Remada unilateral com halter": "0292",
  "Barra fixa": "0652", "Barra fixa ou puxada alta": "0652", "Barra fixa supinada (chin-up)": "1326",
  "Pull-up assistido": "0017", "Hiperextensão lombar": "0489", "Levantamento terra": "0032",
  "Encolhimento na polia": "0220", "Encolhimento com barra": "0095", "Encolhimento com halteres": "0406",
  "Face pull": "5656", "Face pull na polia": "5656",
  // Ombros
  "Desenvolvimento com halteres": "0405", "Desenvolvimento Arnold": "2137", "Desenvolvimento máquina": "0603",
  "Desenvolvimento": "0091", "Desenvolvimento militar com barra": "1457", "Desenvolvimento por trás da nuca": "0086",
  "Elevação lateral": "0334", "Elevação lateral em pé + sentado": "0334", "Elevação lateral na máquina": "0584",
  "Elevação lateral na polia": "0178", "Elevação lateral unilateral": "0355",
  "Elevação frontal": "0310", "Elevação frontal em pé + sentado": "0310",
  "Crucifixo inverso": "0602", "Crucifixo invertido na máquina": "0602",
  "Crucifixo inverso com halteres": "0383", "Crucifixo invertido no banco": "0326",
  "Remada alta": "0120", "Remada alta na polia": "0246",
  // Bíceps e antebraço
  "Rosca direta": "0031", "Rosca direta com barra": "0031", "Drag curl": "0038",
  "Bíceps alternado com halter": "0285", "Rosca alternada com halteres": "0285", "Rosca simultânea com halteres": "0294",
  "Rosca martelo": "0313", "Bíceps corda na polia": "0165", "Bíceps scott livre": "0070", "Rosca scott": "0070",
  "Rosca concentrada": "0297", "Rosca inclinada": "0318", "Rosca no banco inclinado": "0318",
  "Rosca na polia baixa": "0868", "Rosca no cross-over": "1636", "Rosca bíceps na máquina": "0575",
  "Rosca spider": "0454", "Rosca Zottman": "0439", "Rosca inversa": "0080", "Rosca inversa com barra W": "0451",
  "Rosca inversa com halteres": "0429", "Rosca de punho": "0126", "Rosca de punho invertida": "0082",
  "Wrist roller": "0859", "Farmer's walk": "2133",
  // Tríceps
  "Tríceps corda": "0200", "Tríceps na polia com corda": "0200", "Tríceps barra na polia": "0201",
  "Tríceps unilateral na polia": "1723", "Tríceps coice na polia": "0860", "Tríceps coice com halter": "0333",
  "Tríceps francês unilateral": "0423", "Francês com halter": "0430",
  "Tríceps francês": "0194", "Tríceps francês na polia": "0194", "Tríceps francês na polia alta": "1724",
  "Extensão de tríceps acima da cabeça na polia": "0194",
  "Tríceps testa": "0060", "Tríceps testa com halteres": "0351",
  "Tríceps na máquina": "0607", "Supino fechado": "0030", "Mergulho no banco": "0129",
  "Mergulho assistido na máquina": "0019", "Paralelas": "0814",
  // Pernas e glúteos
  "Agachamento livre": "0043", "Agachamento frontal": "0042", "Agachamento smith": "0770",
  "Agachamento sumô com barra": "0124", "Agachamento búlgaro": "2290", "Passada búlgara com halteres": "2290",
  "Hack machine": "0743", "Leg press 45": "0739", "Leg press 45°": "0739", "Leg Press": "0739",
  "Leg press unilateral": "1425", "Cadeira extensora": "0585", "Extensora": "0585",
  "Cadeira flexora": "0599", "Mesa flexora": "0586", "Cadeira flexora deitada": "0586",
  "Cadeira abdutora": "0597", "Cadeira adutora": "0598", "Stiff com barra": "0116", "Stiff com halteres": "0432",
  "Levantamento terra romeno": "0085", "Terra romeno": "0085", "Levantamento terra sumô": "0117",
  "Good morning": "0044", "Afundo": "0336", "Afundo com halteres": "0336", "Passada (walking lunge)": "4295",
  "Step-up com halteres": "0431", "Hip Thrust": "1060", "Elevação pélvica com barra": "1060",
  "Hip thrust na máquina": "2146",
  // Panturrilha
  "Panturrilha em pé": "0605", "Panturrilha na máquina em pé": "0605", "Panturrilha em pé com barra": "1372",
  "Panturrilha sentada": "0594", "Panturrilha sentado": "0594", "Panturrilha no leg press": "0738",
  "Panturrilha unilateral com halter": "0409", "Panturrilha unilateral em pé": "0409", "Burrinho (donkey calf raise)": "1253",
  // Abdômen
  "Abdominal reto (crunch)": "0274", "Abdominal bicicleta": "0003", "Abdominal canivete": "0507",
  "Elevação de pernas": "0620", "Elevação de pernas na barra fixa": "0472", "Roda abdominal": "0857",
  "Russian twist": "0687", "Abdominal na máquina": "1452",
  // Cardio
  "Esteira": "3666", "Esteira - corrida": "0685", "Bicicleta ergométrica": "2138", "Bike Ergométrica": "2138",
  "Escada (stairmaster)": "2311", "Remo ergômetro": "1161", "Pular corda": "2612",
};

export const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const BY_NAME = new Map(Object.entries(MAP).filter(([, id]) => id).map(([n, id]) => [norm(n), id]));

/** Código do exercício na biblioteca do openGym, ou null quando não há equivalente direto. */
export const openGymIdFor = (name: string): string | null => BY_NAME.get(norm(name)) ?? null;

export const mappedOpenGymIds = () => [...new Set(BY_NAME.values())];
export const mappedNames = () => Object.entries(MAP).filter(([, id]) => id);
