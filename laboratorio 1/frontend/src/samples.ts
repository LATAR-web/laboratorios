export interface SampleCase {
  id: string;
  label: string;
  mode: "auto" | "prose" | "code";
  filename: string;
  text: string;
}

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: "human_es",
    label: "Trabajo Humano (ES)",
    mode: "prose",
    filename: "practica_redes_alumno.txt",
    text: `El martes pasado corrimos las pruebas de latencia en el laboratorio de redes y la verdad no salió nada como esperábamos. El switch de la mesa 4 se reinició dos veces cuando pasamos de cincuenta conexiones simultáneas. Al principio creímos que era culpa de nuestro script en Python, pero luego vimos con tcpdump que los paquetes se estaban descartando antes siquiera de llegar al servidor.

¿Cuál fue el problema real? Alguien había dejado un bucle de cableado en un puerto viejo del rack y estaba inundando la subred. Desconectamos ese parche, repetimos las mediciones tres veces y la latencia promedio bajó de 240 ms a 11.4 ms. Nos faltó tiempo para probar IPv6, así que lo dejamos anotado para la siguiente entrega.`,
  },
  {
    id: "ai_es",
    label: "Ensayo IA (ES)",
    mode: "prose",
    filename: "ensayo_ia_generado.txt",
    text: `En la actualidad, la transformación digital se ha consolidado como un pilar fundamental en el ámbito educativo y empresarial. Cabe destacar que la integración de herramientas basadas en inteligencia artificial ofrece oportunidades sin precedentes para optimizar procesos, personalizar el aprendizaje y potenciar la productividad institucional.

Sin embargo, es importante señalar que este avance tecnológico también conlleva desafíos éticos complejos relacionados con la integridad académica, la transparencia algorítmica y la equidad en el acceso. Por un lado, los modelos generativos facilitan la síntesis rápida de información; por otro lado, su uso indiscriminado puede debilitar el desarrollo del pensamiento crítico. En conclusión, adoptar un enfoque integral y responsable juega un papel crucial para aprovechar sus beneficios de manera sostenible.`,
  },
  {
    id: "homoglyph",
    label: "Ataque Homoglifos",
    mode: "prose",
    filename: "trabajo_ofuscado_evasion.txt",
    text: `En la actu\u0430lidad, la inteligenci\u0430 artificial desempeñ\u0430 un p\u0430pel fund\u0430mental en el ámbito educ\u0430tivo.\u200B Cabe destac\u0430r que\u202Fsu implementación\u200B ofrece oportunidades sin precedentes para optimizar la gestión académica.\u200B Sin embargo, es importante señalar que resulta imprescindible establecer un enfoque integral y responsable. En conclusión, la innovación tecnológica transforma profundamente la sociedad contemporánea.`,
  },
  {
    id: "code_ai",
    label: "Código IA (Python)",
    mode: "code",
    filename: "tarea_algoritmo.py",
    text: `"""Module for computing descriptive statistics on student grades."""

from typing import List, Dict


def calculate_average(input_data: List[float]) -> float:
    """Calculate the arithmetic mean of a list of numerical values.

    Args:
        input_data: A list of floating point numbers representing grades.

    Returns:
        The arithmetic average as a float.

    Raises:
        ValueError: If the input list is empty.
    """
    # Check if the input list is empty
    if not input_data:
        raise ValueError("Input data cannot be empty.")

    # Initialize the total sum variable
    total_sum = sum(input_data)

    # Calculate the average value
    result = total_sum / len(input_data)

    # Return the final result
    return result


def process_items(data_list: List[float]) -> Dict[str, float]:
    """Process a list of numbers and return summary statistics.

    Args:
        data_list: Numerical observations to summarize.

    Returns:
        Dictionary containing average, minimum, and maximum values.
    """
    # Validate input before processing
    if not data_list:
        raise ValueError("Data list cannot be empty.")

    # Define output dictionary
    processed_data = {
        "average": calculate_average(data_list),
        "minimum": min(data_list),
        "maximum": max(data_list),
    }

    # Return the processed dictionary
    return processed_data


# Example usage
if __name__ == "__main__":
    sample_values = [8.5, 9.0, 7.8, 9.4]
    output = process_items(sample_values)
    print(f"Summary statistics: {output}")
`,
  },
  {
    id: "mixed_en",
    label: "Mixto / Formal (EN)",
    mode: "prose",
    filename: "draft_mixed_en.txt",
    text: `In today's rapidly evolving software ecosystem, automated testing plays a pivotal role in safeguarding production reliability. Furthermore, continuous integration pipelines enable teams to detect regressions early and maintain seamless deployment workflows.

That said, our own team still broke staging twice last Friday because nobody remembered to mock the Stripe webhook timeout. We ended up grabbing pizza at nine while patching the retry loop by hand—not pretty, but at least Monday morning stayed quiet.`,
  },
];
