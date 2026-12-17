//! Random operation sequences against the model used by the property tests.
#![no_main]
#[path = "../../contracts/registry/tests/common/mod.rs"]
mod common;
use arbitrary::{Arbitrary, Result, Unstructured};
use common::model::{Model, Op, INVOICES};
use libfuzzer_sys::fuzz_target;

fn op(u: &mut Unstructured) -> Result<Op> {
    let n = u.int_in_range(0..=INVOICES - 1)?;
    let mut who = || u.int_in_range(0u8..=3);
    let (by, other) = (who()?, who()?);
    let amount = i128::from(i64::arbitrary(u)?);
    Ok(match u.int_in_range(0..=13)? {
        0 => Op::Ack { n, face: amount },
        1 => Op::Plain { n, face: amount },
        2 => Op::Ask { n, by, min: amount, named: u.arbitrary::<bool>()?.then_some(other) },
        3 => Op::Unask { n },
        4 => Op::Pledge { n, by, advance: amount, level: other.min(2) },
        5 => Op::Lock { n, by, owner: other, advance: amount },
        6 => Op::Pay { n, by, amount },
        7 => Op::Transfer { n, by, to: other },
        8 => Op::Release { n, by },
        9 => Op::Cancel { n, by },
        10 => Op::Dispute { n, by },
        11 => Op::Nfe { n, face: amount },
        12 => Op::Lapse { n },
        _ => Op::Resolve { n, upheld: other % 2 == 0 },
    })
}

fuzz_target!(|data: &[u8]| {
    let mut u = Unstructured::new(data);
    let mut model = Model::new();
    model.w.env.cost_estimate().budget().reset_unlimited();
    for _ in 0..30 {
        let Ok(op) = op(&mut u) else { break };
        model.apply(&op);
        model.check(&op);
        if u.is_empty() {
            break;
        }
    }
});
