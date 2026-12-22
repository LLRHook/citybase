//! A plain window around the page, drawn by the web view the system already has.
use crate::paths::data_dir;
use std::path::PathBuf;
use std::sync::mpsc::Sender;
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::WindowBuilder;
use wry::{DragDropEvent, WebContext, WebViewBuilder};

/// The page mentions dropping folders only where that works.
const DROP: &str = "window.canDrop = true";
/// Without an app menu, the usual keys for closing a window need a hand.
const KEYS: &str = "addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && (e.key === 'q' || e.key === 'w')) window.ipc.postMessage('close') })";

pub fn show(url: &str, drop_off: Sender<PathBuf>) -> Result<(), String> {
    let events = EventLoopBuilder::<()>::with_user_event().build();
    let close = events.create_proxy();
    #[allow(unused_mut)]
    let mut window = WindowBuilder::new().with_title("citybase").with_inner_size(LogicalSize::new(1280.0, 820.0)).with_min_inner_size(LogicalSize::new(360.0, 480.0));
    #[cfg(windows)]
    {
        use tao::platform::windows::IconExtWindows;
        window = window.with_window_icon(tao::window::Icon::from_resource(1, None).ok());
    }
    let window = window.build(&events).map_err(|e| e.to_string())?;
    let mut context = WebContext::new(Some(data_dir().join("webview")));
    let home = url.to_string();
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((47, 138, 155, 255))
        .with_initialization_script(KEYS)
        .with_initialization_script(DROP)
        .with_drag_drop_handler(move |e| {
            if let DragDropEvent::Drop { paths, .. } = e {
                for p in paths.into_iter().filter(|p| p.is_dir()) {
                    let _ = drop_off.send(p);
                }
            }
            true
        })
        .with_navigation_handler(move |to| to.starts_with(&home))
        .with_ipc_handler(move |_| {
            let _ = close.send_event(());
        })
        .with_url(url);
    #[cfg(any(target_os = "macos", windows))]
    let view = view.build(&window);
    #[cfg(not(any(target_os = "macos", windows)))]
    let view = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        view.build_gtk(window.default_vbox().ok_or("no window to draw in")?)
    };
    let view = view.map_err(|e| format!("could not open a window ({e}). Try --browser"))?;
    events.run(move |event, _, flow| {
        let _ = (&view, &context);
        *flow = ControlFlow::Wait;
        if matches!(event, Event::UserEvent(()) | Event::WindowEvent { event: WindowEvent::CloseRequested, .. }) {
            *flow = ControlFlow::Exit;
        }
    })
}
