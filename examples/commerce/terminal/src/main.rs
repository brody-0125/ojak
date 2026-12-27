//! 물류센터 단말 시뮬레이터. WMS의 REST API만 호출한다.
mod queue;
mod wms;
mod worker;

use std::path::PathBuf;
use std::time::{Duration, Instant};

use clap::{Parser, Subcommand};
use tokio::io::{AsyncBufReadExt, BufReader};
use wms_client::models::{Task, claim_next_request::Types};

use queue::OfflineQueue;
use wms::{Device, Wms};
use worker::{Worker, remaining};

#[derive(Parser)]
#[command(about = "물류센터 단말 시뮬레이터")]
struct Cli {
    #[arg(long, env = "WMS_URL", default_value = "http://localhost:8000/wms/api/v1")]
    wms_url: String,
    #[arg(long, env = "DEVICE_ID", default_value = "pda-07")]
    device: String,
    #[arg(long, env = "WORKER_BADGE", default_value = "W1023")]
    worker: String,
    /// 통신이 끊긴 동안의 스캔을 보관할 파일
    #[arg(long, env = "QUEUE_FILE", default_value = "terminal-queue.jsonl")]
    queue: PathBuf,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// 들어오는 작업을 스스로 처리한다
    Auto {
        /// 새 작업이 이 시간(초) 동안 없으면 끝낸다. 0이면 계속 기다린다
        #[arg(long, default_value_t = 0)]
        idle: u64,
        /// 작업 종류를 쉼표로 고른다. 예: PICK,PACK
        #[arg(long, value_delimiter = ',')]
        types: Vec<String>,
        /// 스캔하는 동안 통신이 끊긴 것처럼 보관했다가 한꺼번에 보낸다
        #[arg(long)]
        offline: bool,
    },
    /// 피킹 작업을 받아 첫 상품이 없다고 신고한다
    Shortage,
    /// 명령을 입력하며 직접 작업한다
    Manual,
}

const ALL: [Types; 6] = [Types::Receive, Types::Putaway, Types::Pick, Types::Pack, Types::Count, Types::ReturnInspect];

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    let device = Device { key: format!("temp-{}", cli.device), id: cli.device, worker: cli.worker };
    let wms = Wms::connect(&cli.wms_url, device).await?;
    let mut worker = Worker { wms, queue: OfflineQueue::open(cli.queue), offline: false };
    match cli.command {
        Command::Auto { idle, types, offline } => {
            worker.offline = offline;
            auto(&mut worker, Duration::from_secs(idle), &parse_types(&types)?).await
        }
        Command::Shortage => shortage(&mut worker).await,
        Command::Manual => manual(&mut worker).await,
    }
}

fn parse_types(names: &[String]) -> anyhow::Result<Vec<Types>> {
    if names.is_empty() {
        return Ok(ALL.to_vec());
    }
    names.iter().map(|n| serde_json::from_value(n.as_str().into()).map_err(|_| anyhow::anyhow!("모르는 작업 종류입니다: {n}"))).collect()
}

async fn auto(worker: &mut Worker, idle: Duration, types: &[Types]) -> anyhow::Result<()> {
    let mut last_work = Instant::now();
    loop {
        match worker.wms.claim_next(types).await? {
            Some(task) => {
                worker.work(&task).await?;
                last_work = Instant::now();
            }
            None if !idle.is_zero() && last_work.elapsed() >= idle => return Ok(()),
            None => tokio::time::sleep(Duration::from_millis(500)).await,
        }
    }
}

async fn shortage(worker: &mut Worker) -> anyhow::Result<()> {
    let task = worker.wms.claim_next(&[Types::Pick]).await?.ok_or_else(|| anyhow::anyhow!("피킹 작업이 없습니다."))?;
    let line = task.lines.iter().find(|l| remaining(l) > 0).ok_or_else(|| anyhow::anyhow!("집을 상품이 없습니다."))?;
    worker.wms.report_shortage(&task.task_id, &line.location_barcode, &line.sku_barcode, remaining(line)).await?;
    println!("결품 신고: {} {} x{}", line.location_barcode, line.sku_name, remaining(line));
    Ok(())
}

const HELP: &str = "next                      다음 작업 받기
scan <위치> <바코드> [수량]  스캔
done                      작업 완료 (포장이면 송장 발급과 상차까지)
missing <위치> <바코드> <수량>  결품 신고
release                   작업 반납
offline / online          통신 끊김 흉내 / 복구
quit                      끝내기";

async fn manual(worker: &mut Worker) -> anyhow::Result<()> {
    println!("{HELP}");
    let mut task = worker.wms.my_tasks().await?.into_iter().next();
    if let Some(t) = &task {
        show(t);
    }
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Some(line) = lines.next_line().await? {
        let words: Vec<&str> = line.split_whitespace().collect();
        if words == ["quit"] {
            break;
        }
        // 거절은 작업자에게 보여주고 계속한다.
        if let Err(e) = command(worker, &mut task, &words).await {
            println!("\x07거절: {e}");
        }
    }
    Ok(())
}

async fn command(worker: &mut Worker, task: &mut Option<Task>, words: &[&str]) -> anyhow::Result<()> {
    match (words, task.clone()) {
        ([], _) => {}
        (["offline"], _) => worker.offline = true,
        (["online"], _) => {
            worker.offline = false;
            worker.flush().await?;
        }
        (["next"], _) => {
            *task = worker.wms.claim_next(&ALL).await?;
            match task {
                Some(t) => show(t),
                None => println!("대기 중인 작업이 없습니다."),
            }
        }
        (["scan", location, barcode, rest @ ..], Some(t)) => {
            let quantity = rest.first().map_or(Ok(1), |q| q.parse())?;
            match worker.scan(&t, location, barcode, quantity).await? {
                Some(remaining) => println!("확인. 남은 수량 {remaining}"),
                None => println!("기기에 보관했습니다."),
            }
        }
        (["missing", location, barcode, quantity], Some(t)) => {
            worker.wms.report_shortage(&t.task_id, location, barcode, quantity.parse()?).await?;
            // 남은 상품이 있으면 작업이 이어지고, 없으면 끝난다.
            *task = worker.wms.my_tasks().await?.into_iter().find(|next| next.task_id == t.task_id);
            match task {
                Some(rest) => show(rest),
                None => println!("출고할 상품이 남지 않아 작업을 끝냅니다."),
            }
        }
        (["done"], Some(t)) => {
            let latest = worker.wms.task(&t.task_id).await?;
            worker.finish(&latest).await?;
            *task = None;
        }
        (["release"], Some(t)) => {
            worker.wms.release(&t.task_id).await?;
            *task = None;
        }
        (["scan" | "missing" | "done" | "release", ..], None) => println!("먼저 next로 작업을 받아 주세요."),
        _ => println!("{HELP}"),
    }
    Ok(())
}

fn show(task: &Task) {
    println!("{:?} {}", task.r#type, task.task_id);
    for l in &task.lines {
        println!("  {} {} {} {}/{}", l.location_barcode, l.sku_barcode, l.sku_name, l.scanned_quantity, l.expected_quantity);
    }
}
