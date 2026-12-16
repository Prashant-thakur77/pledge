//! Compares the contract with the independent Python validator on real access
//! keys. They name real companies, so they are not in the repository: run
//! `eval/data/fetch_nfe.py` first, then
//! `cargo test -p pledge-registry --release --test real_keys -- --ignored`.
mod common;
use common::*;
use pledge_registry::*;
use soroban_sdk::BytesN;

#[test]
#[ignore = "needs the downloaded data set"]
fn contract_agrees_on_every_real_access_key() {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../eval/");
    let text = std::fs::read_to_string(format!("{root}data/raw/nfe/202401_keys.txt")).unwrap();
    let (mut checked, mut valid, mut mismatches) = (0, 0, 0);
    for chunk in text.lines().collect::<Vec<_>>().chunks(1000) {
        let w = World::new();
        w.env.cost_estimate().budget().reset_unlimited();
        for line in chunk {
            let (key, expected) = line.split_once(' ').unwrap();
            // Damage every tenth key, so that refusals are compared too.
            let damaged = checked % 10 == 0;
            let last = (key.as_bytes()[43] - b'0' + u8::from(damaged)) % 10;
            let claim = NfeClaim {
                chave: w.bytes(&format!("{}{last}", &key[..43])),
                buyer_ref: BytesN::from_array(&w.env, &[0; 32]),
                face: 1,
            };
            let accepted = w
                .reg
                .try_inspect(&w.seller, &Evidence::BrazilNfe(claim))
                .is_ok();
            mismatches += u32::from(accepted != (expected == "1" && !damaged));
            valid += u32::from(accepted);
            checked += 1;
        }
    }
    let json = format!(
        "{{\n  \"month\": \"202401\",\n  \"keys_checked\": {checked},\n  \"damaged_on_purpose\": {},\n  \"accepted\": {valid},\n  \"mismatches\": {mismatches}\n}}\n",
        (checked + 9) / 10
    );
    std::fs::write(format!("{root}results/access_keys.json"), &json).unwrap();
    assert_eq!(mismatches, 0, "{json}");
}
