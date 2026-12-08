mod forensics;
mod json_io;
mod metrics;

use std::env;
use std::fs;
use std::io::{self, Read};

fn main() {
    let args: Vec<String> = env::args().collect();
    let text = if args.len() >= 3 && args[1] == "--file" {
        match fs::read_to_string(&args[2]) {
            Ok(content) => content,
            Err(err) => {
                eprintln!("Error leyendo archivo '{}': {}", args[2], err);
                std::process::exit(1);
            }
        }
    } else {
        let mut buf = String::new();
        if let Err(err) = io::stdin().read_to_string(&mut buf) {
            eprintln!("Error leyendo stdin: {}", err);
            std::process::exit(1);
        }
        buf
    };

    let stylo = metrics::analyze_stylometry(&text);
    let foren = forensics::analyze_forensics(&text, stylo.word_count);
    let json = json_io::serialize_report(&stylo, &foren);
    print!("{}", json);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_homoglyph_and_zero_width_evasion() {
        // Contains Cyrillic 'а' (\u{0430}) inside "trabаjo" and zero-width space \u{200B}
        let sample = "Este trab\u{0430}jo contiene\u{200B} trucos\u{200B} invisibles\u{200B} y espacios\u{202F}raros.";
        let stylo = metrics::analyze_stylometry(sample);
        let foren = forensics::analyze_forensics(sample, stylo.word_count);
        assert_eq!(foren.homoglyph_count, 1);
        assert_eq!(foren.zero_width_count, 3);
        assert_eq!(foren.narrow_nbsp_count, 1);
        assert!(foren.forensic_risk_score > 0.5);
        assert!(foren.findings.iter().any(|f| f.code == "HOMOGLYPH_EVASION"));
    }

    #[test]
    fn burstiness_distinguishes_uniform_vs_varied_prose() {
        let uniform = "La inteligencia artificial transforma profundamente las industrias contemporáneas mediante soluciones automatizadas eficientes. \
                       Los algoritmos modernos analizan enormes volúmenes de información estructurada para optimizar decisiones estratégicas empresariales. \
                       Las organizaciones globales adoptan plataformas digitales avanzadas para fortalecer significativamente su competitividad operativa diaria. \
                       En conclusión, la integración tecnológica responsable representa un pilar fundamental para el desarrollo económico sostenible.";
        let varied = "¡Qué lío ayer en el laboratorio! Se cayó la red. \
                      Al final tuvimos que correr las mediciones a mano durante casi tres horas porque el sensor térmico de la mesa dos daba lecturas rarísimas y nadie encontraba el cable de repuesto. \
                      ¿Sirvió? Sí, más o menos. Los datos salieron feos pero reales.";

        let s_uniform = metrics::analyze_stylometry(uniform);
        let s_varied = metrics::analyze_stylometry(varied);
        assert!(s_uniform.burstiness < s_varied.burstiness);
        assert!(s_uniform.stylometry_ai_score > s_varied.stylometry_ai_score);
    }

    #[test]
    fn lzw_compression_detects_redundancy() {
        let repetitive = "la tecnología moderna avanza cada día. ".repeat(20);
        let diverse = "Ayer caminaba por Oaxaca pensando en física cuántica, café tostado, guitarras viejas y ecuaciones diferenciales parciales sin resolver.";
        let r_rep = metrics::lzw_compression_ratio(&repetitive);
        let r_div = metrics::lzw_compression_ratio(diverse);
        assert!(r_rep < r_div);
    }

    #[test]
    fn json_output_escapes_special_characters() {
        let sample = "Cita: \"Hola\\mundo\"\nSegunda línea.";
        let stylo = metrics::analyze_stylometry(sample);
        let foren = forensics::analyze_forensics(sample, stylo.word_count);
        let out = json_io::serialize_report(&stylo, &foren);
        assert!(out.contains("\"engine\": \"rust-stylometry-core\""));
        assert!(out.contains("\\\"Hola\\\\mundo\\\""));
    }
}
