import { Boxes, Cog, Factory, FlaskConical, Layers, Package, ShieldCheck, Truck, Warehouse, Wrench } from 'lucide-react'

// Color de cada área, el mismo en todas las pantallas (sin azul: ese es del horario general); sin área: gris
const COLORES = ['#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d', '#dc2626', '#0d9488']
export const colorArea = (id) => (id ? COLORES[id % COLORES.length] : '#94a3b8')

// Ícono según el nombre del área; si no se reconoce, uno fijo por área
const POR_NOMBRE = [
  [/calidad/i, ShieldCheck],
  [/manten/i, Wrench],
  [/embarq|log[ií]st|env[ií]o/i, Truck],
  [/almac|amp|materia/i, Warehouse],
  [/apt|terminad|accesor/i, Package],
  [/tuber|produc|manufact|planta/i, Factory],
  [/laborat/i, FlaskConical],
]
const OTROS = [Layers, Boxes, Cog]

export default function AreaIcono({ id, nombre = '', size = 14 }) {
  const Icono = POR_NOMBRE.find(([r]) => r.test(nombre))?.[1] || (id ? OTROS[id % OTROS.length] : Layers)
  return <Icono size={size} />
}
