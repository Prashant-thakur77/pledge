//! Random sequences of operations, compared with a simple model after each step.
mod common;
use common::{
    model::{Model, Op, INVOICES},
    UNIT,
};
use proptest::prelude::*;

fn op() -> impl Strategy<Value = Op> {
    let n = 0..INVOICES;
    // Accounts: 0 seller, 1 buyer, 2 factor, 3 other.
    let who = 0u8..4;
    let face = prop_oneof![1i128..100, 1i128..10_000_000, Just(-1), Just(0)];
    let amount = prop_oneof![1i128..1000, 1i128..(200_000 * UNIT), Just(0), Just(-5)];
    prop_oneof![
        3 => (n.clone(), face.clone()).prop_map(|(n, face)| Op::Ack { n, face }),
        1 => (n.clone(), face.clone()).prop_map(|(n, face)| Op::Plain { n, face }),
        2 => (n.clone(), face).prop_map(|(n, face)| Op::Nfe { n, face }),
        4 => (n.clone(), prop_oneof![4 => Just(0u8), 1 => who.clone()], 1i128..1000, prop::option::weighted(0.4, who.clone()))
            .prop_map(|(n, by, min, named)| Op::Ask { n, by, min, named }),
        1 => n.clone().prop_map(|n| Op::Unask { n }),
        5 => (n.clone(), who.clone(), amount.clone(), 0u8..3).prop_map(|(n, by, advance, level)| Op::Pledge { n, by, advance, level }),
        2 => (n.clone(), who.clone(), who.clone(), amount.clone()).prop_map(|(n, by, owner, advance)| Op::Lock { n, by, owner, advance }),
        5 => (n.clone(), who.clone(), amount).prop_map(|(n, by, amount)| Op::Pay { n, by, amount }),
        2 => (n.clone(), who.clone(), who.clone()).prop_map(|(n, by, to)| Op::Transfer { n, by, to }),
        1 => (n.clone(), who.clone()).prop_map(|(n, by)| Op::Release { n, by }),
        1 => (n.clone(), who.clone()).prop_map(|(n, by)| Op::Cancel { n, by }),
        1 => (n.clone(), who).prop_map(|(n, by)| Op::Dispute { n, by }),
        1 => (n.clone(), any::<bool>()).prop_map(|(n, upheld)| Op::Resolve { n, upheld }),
        1 => n.prop_map(|n| Op::Lapse { n }),
    ]
}

proptest! {
    // The default suits a normal test run; `PROPTEST_CASES` raises it.
    #![proptest_config(ProptestConfig { failure_persistence: None, ..ProptestConfig::with_cases(
        std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(64)) })]

    #[test]
    fn invariants_hold(ops in prop::collection::vec(op(), 1..40)) {
        let mut m = Model::new();
        m.w.env.cost_estimate().budget().reset_unlimited();
        for op in &ops {
            m.apply(op);
            m.check(op);
        }
    }
}
